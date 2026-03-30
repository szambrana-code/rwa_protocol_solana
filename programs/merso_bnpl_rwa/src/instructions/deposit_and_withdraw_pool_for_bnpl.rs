use anchor_lang::prelude::*;
use anchor_lang::AccountDeserialize;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};
use merso_common::constants::{
    MASTER_SEED, MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID, MERSO_POOL_RWA_PROGRAM_ID,
    ROLES_STATE_SEED, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
};
use merso_pool_rwa::constants::POOL_STATE_SEED;
use merso_pool_rwa::state::AllowedBuyer;

use crate::constants::{BNPL_STATE_SEED, CUSTOMER_CONFIG_SEED, LOAN_SEED};
use crate::error::BnplError;
use crate::helpers::require_master_and_roles;
use crate::state::{BnplLoan, BnplState, CustomerConfig};

fn require_tp_key(tp: &Pubkey) -> Result<()> {
    require!(
        *tp == TOKEN_PROGRAM_ID || *tp == TOKEN_2022_PROGRAM_ID,
        BnplError::TransferFailed
    );
    Ok(())
}

fn spl_account_meta(data: &[u8]) -> Result<(Pubkey, Pubkey, u64)> {
    require!(data.len() >= 72, BnplError::TransferFailed);
    let mint = Pubkey::try_from(&data[0..32]).map_err(|_| error!(BnplError::TransferFailed))?;
    let owner =
        Pubkey::try_from(&data[32..64]).map_err(|_| error!(BnplError::TransferFailed))?;
    let amount = u64::from_le_bytes(data[64..72].try_into().unwrap());
    Ok((mint, owner, amount))
}

/// Paso 1 del leg pool: usuario ingresa 50% al vault; el pool retira 85% del **precio** al ATA de `bnpl_state`.
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, item_id: u64)]
pub struct DepositAndWithdrawPoolForBnpl<'info> {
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
        constraint = !loan.pool_withdraw_done @ BnplError::PoolWithdrawStepAlreadyDone,
        constraint = !loan.pool_leg_complete @ BnplError::PoolLegAlreadyDone,
        constraint = !loan.completed @ BnplError::LoanAlreadyCompleted,
    )]
    pub loan: Account<'info, BnplLoan>,

    /// CHECK: programa master RWA.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ BnplError::WrongMasterProgram,
        constraint = merso_master_program.executable @ BnplError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state`.
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state`.
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    #[account(
        seeds = [BNPL_STATE_SEED],
        bump = bnpl_state.bump,
        constraint = bnpl_state.limits_program == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = bnpl_state.pool_program == pool_program.key() @ BnplError::WrongPoolProgram,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    /// CHECK: customer_config de BNPL; se valida owner, PDA y contenido en handler.
    #[account(
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump
    )]
    pub customer_config: UncheckedAccount<'info>,

    /// CHECK: ejecutable `merso_pool_rwa`.
    #[account(
        constraint = pool_program.key() == MERSO_POOL_RWA_PROGRAM_ID @ BnplError::WrongPoolProgram,
        constraint = pool_program.executable @ BnplError::WrongPoolProgram
    )]
    pub pool_program: UncheckedAccount<'info>,

    /// CHECK: PDA `pool_state`.
    #[account(
        seeds = [POOL_STATE_SEED],
        bump,
        seeds::program = pool_program.key()
    )]
    pub pool_state: UncheckedAccount<'info>,

    /// CHECK: PDA `allowed_buyer` del pool; se valida su contenido en handler.
    pub allowed_buyer: UncheckedAccount<'info>,

    pub token_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Interface<'info, TokenInterface>,

    /// CHECK: ATA del usuario.
    #[account(mut)]
    pub user_token_account: UncheckedAccount<'info>,

    #[account(
        init_if_needed,
        payer = fee_payer,
        associated_token::mint = token_mint,
        associated_token::authority = pool_state,
        associated_token::token_program = token_program,
    )]
    pub pool_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = fee_payer,
        associated_token::mint = token_mint,
        associated_token::authority = bnpl_state,
        associated_token::token_program = token_program,
    )]
    pub bnpl_token_account: InterfaceAccount<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

pub fn handler(
    ctx: Context<DepositAndWithdrawPoolForBnpl>,
    customer_wallet: Pubkey,
    item_id: u64,
) -> Result<()> {
    require!(ctx.accounts.loan.item_id == item_id, BnplError::Unauthorized);
    require!(
        ctx.accounts.loan.customer_wallet == customer_wallet,
        BnplError::Unauthorized
    );
    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require_tp_key(&ctx.accounts.token_program.key())?;

    let item_token = ctx.accounts.loan.item_token_mint;
    let item_price = ctx.accounts.loan.item_price;
    require!(
        ctx.accounts.token_mint.key() == item_token,
        BnplError::InvalidMint
    );

    {
        let data = ctx.accounts.allowed_buyer.try_borrow_data()?;
        let mut d: &[u8] = &data;
        let ab = AllowedBuyer::try_deserialize(&mut d)?;
        require!(ab.is_allowed, BnplError::InvalidAllowedBuyer);
        require!(ab.buyer == ctx.accounts.bnpl_state.key(), BnplError::InvalidAllowedBuyer);
        require!(
            ab.pool_state == ctx.accounts.pool_state.key(),
            BnplError::InvalidAllowedBuyer
        );
    }

    let down_payment_to_pool = item_price
        .checked_div(2)
        .ok_or(BnplError::InvalidItemPrice)?;
    let fee_bps_1000 = {
        require!(
            ctx.accounts.customer_config.owner == &crate::ID,
            BnplError::Unauthorized
        );
        let data = ctx.accounts.customer_config.try_borrow_data()?;
        let mut d: &[u8] = &data;
        let cfg = CustomerConfig::try_deserialize(&mut d)?;
        require!(cfg.customer_wallet == customer_wallet, BnplError::Unauthorized);
        require!(cfg.fee_bps_1000 > 0 && cfg.fee_bps_1000 <= 1000, BnplError::InvalidCustomerFee);
        cfg.fee_bps_1000
    };
    let percentage_to_pay = 1000u64
        .checked_sub(fee_bps_1000 as u64)
        .ok_or(BnplError::InvalidCustomerFee)?;
    let merchant_payout_from_pool = item_price
        .checked_mul(percentage_to_pay)
        .ok_or(BnplError::InvalidItemPrice)?
        .checked_div(1000)
        .ok_or(BnplError::InvalidItemPrice)?;

    {
        let data = ctx.accounts.user_token_account.try_borrow_data()?;
        let (m, owner, amt) = spl_account_meta(&data)?;
        require!(m == item_token, BnplError::TransferFailed);
        require!(owner == ctx.accounts.user.key(), BnplError::TransferFailed);
        require!(amt >= down_payment_to_pool, BnplError::TransferFailed);
    }
    require!(
        ctx.accounts.pool_token_account.mint == item_token,
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.owner == ctx.accounts.pool_state.key(),
        BnplError::TransferFailed
    );

    let bnpl_key = ctx.accounts.bnpl_state.key();
    let bump = ctx.accounts.bnpl_state.bump;
    let bnpl_seeds: &[&[u8]] = &[BNPL_STATE_SEED, &[bump]];
    let bnpl_signer: &[&[&[u8]]] = &[bnpl_seeds];

    merso_pool_rwa::cpi::transfer_tokens_to_pool(
        CpiContext::new(
            ctx.accounts.pool_program.to_account_info(),
            merso_pool_rwa::cpi::accounts::TransferTokensToPool {
                sender: ctx.accounts.user.to_account_info(),
                pool_state: ctx.accounts.pool_state.to_account_info(),
                token_mint: ctx.accounts.token_mint.to_account_info(),
                token_program: ctx.accounts.token_program.to_account_info(),
                sender_token_account: ctx.accounts.user_token_account.to_account_info(),
                pool_token_account: ctx.accounts.pool_token_account.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                associated_token_program: ctx.accounts.associated_token_program.to_account_info(),
            },
        ),
        item_token,
        down_payment_to_pool,
    )?;

    merso_pool_rwa::cpi::withdraw_token_to_buy_item(
        CpiContext::new_with_signer(
            ctx.accounts.pool_program.to_account_info(),
            merso_pool_rwa::cpi::accounts::WithdrawTokenToBuyItem {
                buyer: ctx.accounts.bnpl_state.to_account_info(),
                merso_master_program: ctx.accounts.merso_master_program.to_account_info(),
                master_state: ctx.accounts.master_state.to_account_info(),
                roles_state: ctx.accounts.roles_state.to_account_info(),
                pool_state: ctx.accounts.pool_state.to_account_info(),
                allowed_buyer: ctx.accounts.allowed_buyer.to_account_info(),
                token_mint: ctx.accounts.token_mint.to_account_info(),
                token_program: ctx.accounts.token_program.to_account_info(),
                pool_token_account: ctx.accounts.pool_token_account.to_account_info(),
                buyer_token_account: ctx.accounts.bnpl_token_account.to_account_info(),
                pool_state_signer: ctx.accounts.pool_state.to_account_info(),
            },
            bnpl_signer,
        ),
        item_token,
        merchant_payout_from_pool,
    )?;

    require!(
        ctx.accounts.bnpl_token_account.mint == item_token,
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.bnpl_token_account.owner == bnpl_key,
        BnplError::TransferFailed
    );
    require!(
        ctx.accounts.bnpl_token_account.amount >= merchant_payout_from_pool,
        BnplError::TransferFailed
    );

    ctx.accounts.loan.pool_withdraw_done = true;
    Ok(())
}
