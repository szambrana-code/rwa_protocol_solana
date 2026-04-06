use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{Mint, TokenInterface};
use merso_common::constants::{
    MASTER_SEED, MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID, MERSO_POOL_RWA_PROGRAM_ID,
    ROLES_STATE_SEED, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
};
use merso_limits_rwa::constants::{BNPL_CUSTOMER_RELATION_SEED, USER_CUSTOMER_CONFIG_SEED};
use merso_pool_rwa::constants::POOL_STATE_SEED;

use crate::constants::{
    BNPL_STATE_SEED, CUSTOMER_ALLOWED_MINT_SEED, LOAN_SEED, MIN_SECONDS_BETWEEN_INSTALLMENTS,
    MIN_SECONDS_BETWEEN_UNPAYMENTS,
};
use crate::error::BnplError;
use crate::events::RwaPortionPaid;
use crate::helpers::require_master_and_roles;
use crate::state::{BnplLoan, BnplState, CustomerAllowedMint};

fn require_allowed_token_program(tp: &Pubkey) -> Result<()> {
    require!(
        *tp == TOKEN_PROGRAM_ID || *tp == TOKEN_2022_PROGRAM_ID,
        BnplError::TransferFailed
    );
    Ok(())
}

fn spl_token_amount(data: &[u8]) -> Result<u64> {
    require!(data.len() >= 72, BnplError::TransferFailed);
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

/// Cuota BNPL: usuario → **vault del Token Pool** (`transfer_tokens_to_pool`), como `payUserItemPortion` en Ethereum.
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, item_id: u64, item_token: Pubkey)]
pub struct PayRwaPortion<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ BnplError::WrongMasterProgram,
        constraint = merso_master_program.executable @ BnplError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state` del master RWA.
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state` del master RWA.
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

    #[account(
        mut,
        seeds = [LOAN_SEED, customer_wallet.as_ref(), user.key().as_ref(), &item_id.to_le_bytes()],
        bump = loan.bump,
        constraint = loan.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = loan.item_token_mint == item_token @ BnplError::InvalidMint,
        constraint = loan.pool_leg_complete @ BnplError::PoolLegIncomplete,
        constraint = !loan.completed @ BnplError::LoanAlreadyCompleted,
        constraint = loan.split_payment > 0 @ BnplError::ItemNotRegistered,
        constraint = loan.last_payment_ts > 0 @ BnplError::ItemNotRegistered,
    )]
    pub loan: Account<'info, BnplLoan>,

    /// `onlyAllowedToken`: el mint del préstamo sigue en la lista del cliente (paridad Solidity).
    #[account(
        seeds = [CUSTOMER_ALLOWED_MINT_SEED, customer_wallet.as_ref(), item_token.as_ref()],
        bump = customer_allowed_mint.bump,
        constraint = customer_allowed_mint.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = customer_allowed_mint.mint == item_token @ BnplError::InvalidMint,
    )]
    pub customer_allowed_mint: Account<'info, CustomerAllowedMint>,

    /// CHECK: ejecutable `merso_limits_rwa`.
    #[account(
        constraint = limits_program.key() == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = limits_program.executable @ BnplError::WrongLimitsProgram
    )]
    pub limits_program: UncheckedAccount<'info>,

    /// CHECK: ejecutable `merso_pool_rwa`.
    #[account(
        constraint = pool_program.key() == MERSO_POOL_RWA_PROGRAM_ID @ BnplError::WrongPoolProgram,
        constraint = pool_program.executable @ BnplError::WrongPoolProgram
    )]
    pub pool_program: UncheckedAccount<'info>,

    /// CHECK: PDA `pool_state` del pool RWA.
    #[account(
        seeds = [POOL_STATE_SEED],
        bump,
        seeds::program = pool_program.key()
    )]
    pub pool_state: UncheckedAccount<'info>,

    /// CHECK: PDA `bnpl_customer_relation` de límites.
    #[account(
        seeds = [BNPL_CUSTOMER_RELATION_SEED, bnpl_state.key().as_ref(), customer_wallet.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub bnpl_customer_relation: UncheckedAccount<'info>,

    /// CHECK: PDA `user_customer_config` de `merso_limits_rwa`.
    #[account(
        mut,
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), user.key().as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub user_customer_config: UncheckedAccount<'info>,

    pub token_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,

    /// CHECK: ATA del usuario.
    #[account(mut)]
    pub user_token_account: UncheckedAccount<'info>,

    /// CHECK: ATA vault del pool (debe existir tras la compra inicial).
    #[account(mut)]
    pub pool_token_account: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

pub fn handler(
    ctx: Context<PayRwaPortion>,
    customer_wallet: Pubkey,
    item_id: u64,
    item_token: Pubkey,
) -> Result<()> {
    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    require!(
        ctx.accounts.token_mint.key() == item_token,
        BnplError::InvalidMint
    );
    require_allowed_token_program(&ctx.accounts.token_program.key())?;

    {
        let ud = ctx.accounts.user_token_account.try_borrow_data()?;
        let mint = Pubkey::try_from(&ud[0..32]).map_err(|_| error!(BnplError::TransferFailed))?;
        let owner = Pubkey::try_from(&ud[32..64]).map_err(|_| error!(BnplError::TransferFailed))?;
        require!(mint == item_token, BnplError::TransferFailed);
        require!(owner == ctx.accounts.user.key(), BnplError::TransferFailed);
    }
    {
        let pd = ctx.accounts.pool_token_account.try_borrow_data()?;
        let mint = Pubkey::try_from(&pd[0..32]).map_err(|_| error!(BnplError::TransferFailed))?;
        let owner = Pubkey::try_from(&pd[32..64]).map_err(|_| error!(BnplError::TransferFailed))?;
        require!(mint == item_token, BnplError::TransferFailed);
        require!(owner == ctx.accounts.pool_state.key(), BnplError::TransferFailed);
    }

    let loan = &mut ctx.accounts.loan;
    require!(loan.item_id == item_id, BnplError::Unauthorized);
    require!(
        loan.installments_remaining > 0,
        BnplError::NoInstallmentsRemaining
    );

    let now = Clock::get()?.unix_timestamp;
    if loan.last_payment_ts != 0 {
        let min_wait = if loan.unpayment_number > 0 {
            MIN_SECONDS_BETWEEN_UNPAYMENTS
        } else {
            MIN_SECONDS_BETWEEN_INSTALLMENTS
        };
        require!(
            now - loan.last_payment_ts >= min_wait,
            BnplError::InstallmentTooSoon
        );
    }

    let amount = loan.split_payment;
    let user_bal = spl_token_amount(&ctx.accounts.user_token_account.try_borrow_data()?)?;
    require!(user_bal >= amount, BnplError::TransferFailed);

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
        amount,
    )?;

    loan.installments_remaining = loan
        .installments_remaining
        .checked_sub(1)
        .ok_or(BnplError::NoInstallmentsRemaining)?;
    loan.last_payment_ts = now;

    if loan.installments_remaining == 0 {
        loan.completed = true;

        let bnpl_key = ctx.accounts.bnpl_state.key();
        let bump = ctx.accounts.bnpl_state.bump;
        let seeds: &[&[u8]] = &[BNPL_STATE_SEED, &[bump]];
        let signer_seeds: &[&[&[u8]]] = &[seeds];

        merso_limits_rwa::cpi::subtract_loan_from_user(
            CpiContext::new_with_signer(
                ctx.accounts.limits_program.to_account_info(),
                merso_limits_rwa::cpi::accounts::SubtractLoanFromUser {
                    signer: ctx.accounts.bnpl_state.to_account_info(),
                    merso_master_program: ctx.accounts.merso_master_program.to_account_info(),
                    master_state: ctx.accounts.master_state.to_account_info(),
                    roles_state: ctx.accounts.roles_state.to_account_info(),
                    bnpl_customer_relation: ctx.accounts.bnpl_customer_relation.to_account_info(),
                    user_customer_config: ctx.accounts.user_customer_config.to_account_info(),
                },
                signer_seeds,
            ),
            bnpl_key,
            ctx.accounts.user.key(),
            customer_wallet,
        )?;
    }

    emit!(RwaPortionPaid {
        customer_wallet,
        user: ctx.accounts.user.key(),
        item_id,
        installments_remaining: loan.installments_remaining,
        pool_vault: ctx.accounts.pool_state.key(),
    });
    Ok(())
}
