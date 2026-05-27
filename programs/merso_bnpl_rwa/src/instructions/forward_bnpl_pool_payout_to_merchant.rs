use anchor_lang::prelude::*;
use anchor_lang::AccountDeserialize;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self};
use anchor_spl::token_2022::{self};
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};
use merso_common::constants::{
    MERSO_LIMITS_RWA_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
};
use anchor_lang::solana_program::program_option::COption;

use crate::constants::{BNPL_INSTALLMENT_COUNT, BNPL_STATE_SEED, CUSTOMER_CONFIG_SEED, LOAN_SEED};
use crate::error::BnplError;
use crate::events::{BnplPoolLegCompleted, PaymentAuthorityDelegated};
use crate::state::{BnplLoan, BnplState, CustomerConfig};

fn require_tp_key(tp: &Pubkey) -> Result<()> {
    require!(
        *tp == TOKEN_PROGRAM_ID || *tp == TOKEN_2022_PROGRAM_ID,
        BnplError::TransferFailed
    );
    Ok(())
}

/// Paso 2 del leg pool: envía el 85% del precio (desde el ATA BNPL) al comercio.
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, item_id: u64)]
pub struct ForwardBnplPoolPayoutToMerchant<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut)]
    pub fee_payer: Signer<'info>,

    #[account(
        mut,
        seeds = [LOAN_SEED, customer_wallet.as_ref(), user.key().as_ref(), &item_id.to_le_bytes()],
        bump = loan.bump,
        constraint = loan.user == user.key() @ BnplError::UserMismatch,
        constraint = loan.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = loan.pool_withdraw_done @ BnplError::PoolWithdrawStepIncomplete,
        constraint = !loan.pool_leg_complete @ BnplError::PoolLegAlreadyDone,
        constraint = !loan.completed @ BnplError::LoanAlreadyCompleted,
    )]
    pub loan: Account<'info, BnplLoan>,

    /// CHECK: comercio.
    #[account(constraint = customer.key() == loan.customer_wallet @ BnplError::Unauthorized)]
    pub customer: UncheckedAccount<'info>,

    #[account(
        seeds = [BNPL_STATE_SEED],
        bump = bnpl_state.bump,
        constraint = bnpl_state.limits_program == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = customer_config.bump,
        constraint = customer_config.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = customer_config.fee_bps_1000 > 0 @ BnplError::InvalidCustomerFee,
        constraint = customer_config.fee_bps_1000 <= 1000 @ BnplError::InvalidCustomerFee,
    )]
    pub customer_config: Account<'info, CustomerConfig>,

    /// CHECK: mismo PDA que `bnpl_state`; destino del `approve` (evita segunda deserialización de `BnplState` en stack).
    #[account(
        constraint = delegate.key() == bnpl_state.key() @ BnplError::Unauthorized,
    )]
    pub delegate: UncheckedAccount<'info>,

    pub token_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,

    #[account(mut)]
    pub bnpl_token_account: InterfaceAccount<'info, TokenAccount>,

    /// CHECK: ATA SPL del usuario para `item_token`; mint/owner y delegación acumulativa validados en el handler.
    #[account(mut)]
    pub user_token_account: UncheckedAccount<'info>,

    #[account(
        init_if_needed,
        payer = fee_payer,
        associated_token::mint = token_mint,
        associated_token::authority = customer,
        associated_token::token_program = token_program,
    )]
    pub customer_token_account: InterfaceAccount<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

pub fn handler(
    ctx: Context<ForwardBnplPoolPayoutToMerchant>,
    customer_wallet: Pubkey,
    item_id: u64,
) -> Result<()> {
    require!(ctx.accounts.loan.item_id == item_id, BnplError::Unauthorized);
    require!(
        ctx.accounts.loan.customer_wallet == customer_wallet,
        BnplError::Unauthorized
    );
    require_tp_key(&ctx.accounts.token_program.key())?;

    let item_token = ctx.accounts.loan.item_token_mint;
    let item_price = ctx.accounts.loan.item_price;
    require!(
        ctx.accounts.customer_config.fee_bps_1000 > 0
            && ctx.accounts.customer_config.fee_bps_1000 <= 1000,
        BnplError::InvalidCustomerFee
    );
    let percentage_to_pay = 1000u64
        .checked_sub(ctx.accounts.customer_config.fee_bps_1000 as u64)
        .ok_or(BnplError::InvalidCustomerFee)?;
    let merchant_payout_from_pool = item_price
        .checked_mul(percentage_to_pay)
        .ok_or(BnplError::InvalidItemPrice)?
        .checked_div(1000)
        .ok_or(BnplError::InvalidItemPrice)?;

    require!(
        ctx.accounts.token_mint.key() == item_token,
        BnplError::InvalidMint
    );
    require!(
        ctx.accounts.bnpl_token_account.mint == item_token,
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.bnpl_token_account.owner == ctx.accounts.bnpl_state.key(),
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.bnpl_token_account.amount >= merchant_payout_from_pool,
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.customer_token_account.mint == item_token,
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.customer_token_account.owner == customer_wallet,
        BnplError::TransferFailed
    );

    let bump = ctx.accounts.bnpl_state.bump;
    let bnpl_seeds: &[&[u8]] = &[BNPL_STATE_SEED, &[bump]];
    let bnpl_signer: &[&[&[u8]]] = &[bnpl_seeds];

    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.bnpl_token_account.to_account_info(),
                mint: ctx.accounts.token_mint.to_account_info(),
                to: ctx.accounts.customer_token_account.to_account_info(),
                authority: ctx.accounts.bnpl_state.to_account_info(),
            },
            bnpl_signer,
        ),
        merchant_payout_from_pool,
        ctx.accounts.token_mint.decimals,
    )?;

    ctx.accounts.loan.pool_leg_complete = true;
    let down_payment_to_pool = item_price
        .checked_div(2)
        .ok_or(BnplError::InvalidItemPrice)?;

    // Delegación SPL (misma tx que el cierre del leg de compra): 4 × split_payment al PDA BNPL.
    let split_payment = ctx.accounts.loan.split_payment;
    let amount_to_delegate_for_this_purchase = split_payment
        .checked_mul(BNPL_INSTALLMENT_COUNT as u64)
        .ok_or(BnplError::InvalidItemPrice)?;

    let total_amount_to_delegate = {
        let data = ctx.accounts.user_token_account.try_borrow_data()?;
        let mut d: &[u8] = &data;
        let ta = TokenAccount::try_deserialize_unchecked(&mut d)?;
        require!(ta.mint == item_token, BnplError::TransferFailed);
        require!(ta.owner == ctx.accounts.user.key(), BnplError::TransferFailed);
        match ta.delegate {
            COption::Some(ref existing) if *existing == ctx.accounts.delegate.key() => ta
                .delegated_amount
                .checked_add(amount_to_delegate_for_this_purchase)
                .ok_or(BnplError::InvalidItemPrice)?,
            _ => amount_to_delegate_for_this_purchase,
        }
    };

    let tp = ctx.accounts.token_program.key();
    let token_prog_ai = ctx.accounts.token_program.to_account_info();
    if tp == TOKEN_PROGRAM_ID {
        let cpi_accounts = token::Approve {
            to: ctx.accounts.user_token_account.to_account_info(),
            delegate: ctx.accounts.delegate.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        token::approve(
            CpiContext::new(token_prog_ai, cpi_accounts),
            total_amount_to_delegate,
        )?;
    } else {
        let cpi_accounts = token_2022::Approve {
            to: ctx.accounts.user_token_account.to_account_info(),
            delegate: ctx.accounts.delegate.to_account_info(),
            authority: ctx.accounts.user.to_account_info(),
        };
        token_2022::approve(
            CpiContext::new(token_prog_ai, cpi_accounts),
            total_amount_to_delegate,
        )?;
    }

    emit!(BnplPoolLegCompleted {
        customer_wallet,
        user: ctx.accounts.user.key(),
        item_id,
        item_token,
        item_price,
        down_payment_to_pool,
        merchant_payout_from_pool,
    });

    emit!(PaymentAuthorityDelegated {
        customer_wallet,
        user: ctx.accounts.user.key(),
        item_id,
        item_token,
        total_amount_delegated: total_amount_to_delegate,
    });
    Ok(())
}
