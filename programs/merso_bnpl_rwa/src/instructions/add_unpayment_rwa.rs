use anchor_lang::prelude::*;
use merso_common::constants::{
    MASTER_SEED, MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED,
};
use merso_common::helpers::{assert_role_only, try_parse_roles_state_data};
use merso_common::role::Role;
use merso_limits_rwa::constants::{BNPL_CUSTOMER_RELATION_SEED, USER_CUSTOMER_CONFIG_SEED};

use crate::constants::{
    BNPL_STATE_SEED, LOAN_SEED, MAX_UNPAYMENTS_BEFORE_LIQUIDATION, MIN_SECONDS_BETWEEN_UNPAYMENTS,
};
use crate::error::BnplError;
use crate::events::{RwaLoanLiquidatedByUnpayment, RwaUnpaymentRecorded};
use crate::helpers::require_master_and_roles;
use crate::state::{BnplLoan, BnplState};

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, borrower: Pubkey, item_id: u64)]
pub struct AddUnpaymentRwa<'info> {
    #[account(mut)]
    pub fee_payer: Signer<'info>,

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
        mut,
        seeds = [BNPL_STATE_SEED],
        bump = bnpl_state.bump,
        constraint = bnpl_state.limits_program == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        mut,
        seeds = [LOAN_SEED, customer_wallet.as_ref(), borrower.as_ref(), &item_id.to_le_bytes()],
        bump = loan.bump,
        constraint = loan.user == borrower @ BnplError::UserMismatch,
        constraint = loan.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = loan.pool_leg_complete @ BnplError::PoolLegIncomplete,
        constraint = !loan.completed @ BnplError::LoanAlreadyCompleted,
        constraint = loan.split_payment > 0 @ BnplError::ItemNotRegistered,
        constraint = loan.last_payment_ts > 0 @ BnplError::ItemNotRegistered,
    )]
    pub loan: Account<'info, BnplLoan>,

    /// CHECK: ejecutable `merso_limits_rwa`.
    #[account(
        constraint = limits_program.key() == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = limits_program.executable @ BnplError::WrongLimitsProgram
    )]
    pub limits_program: UncheckedAccount<'info>,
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
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), borrower.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub user_customer_config: UncheckedAccount<'info>,
}

pub fn handler(
    ctx: Context<AddUnpaymentRwa>,
    customer_wallet: Pubkey,
    borrower: Pubkey,
    item_id: u64,
) -> Result<()> {
    let roles_data = ctx.accounts.roles_state.try_borrow_data()?;
    let (owner, admins, executors) = try_parse_roles_state_data(&roles_data)?;
    assert_role_only(
        &ctx.accounts.fee_payer.key(),
        &owner,
        &admins,
        &executors,
        Role::Executor,
    )?;

    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require!(ctx.accounts.loan.item_id == item_id, BnplError::Unauthorized);

    let loan = &mut ctx.accounts.loan;
    let now = Clock::get()?.unix_timestamp;
    if loan.last_payment_ts != 0 {
        require!(
            now - loan.last_payment_ts >= MIN_SECONDS_BETWEEN_UNPAYMENTS,
            BnplError::UnpaymentTooSoon
        );
    }

    loan.unpayment_number = loan
        .unpayment_number
        .checked_add(1)
        .ok_or(BnplError::TransferFailed)?;
    loan.last_payment_ts = now;

    emit!(RwaUnpaymentRecorded {
        customer_wallet,
        user: borrower,
        item_id,
        unpayment_number: loan.unpayment_number,
    });

    if loan.unpayment_number >= MAX_UNPAYMENTS_BEFORE_LIQUIDATION {
        loan.installments_remaining = 0;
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
            borrower,
            customer_wallet,
        )?;

        emit!(RwaLoanLiquidatedByUnpayment {
            customer_wallet,
            user: borrower,
            item_id,
            unpayment_number: loan.unpayment_number,
        });
    }

    Ok(())
}
