//! Cuota BNPL **sin firma del usuario**: el executor paga la tx y el PDA `bnpl_state` transfiere desde el ATA
//! del prestatario usando la delegación SPL aprobada en `forward_bnpl_pool_payout_to_merchant`
//! (paridad `pay_user_nft_portion_automatic` en `merso_bnpl`).
//!
//! No usa CPI a `transfer_tokens_to_pool` (exige `sender: Signer`); el movimiento es `transfer_checked` con
//! `authority` = PDA BNPL firmando con seeds.

use anchor_lang::prelude::*;
use anchor_lang::AccountDeserialize;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};
use merso_common::constants::{
    MASTER_SEED, MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID, MERSO_POOL_RWA_PROGRAM_ID,
    ROLES_STATE_SEED, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
};
use merso_common::helpers::{assert_role_only, try_parse_roles_state_data};
use merso_common::role::Role;
use merso_limits_rwa::constants::{BNPL_CUSTOMER_RELATION_SEED, USER_CUSTOMER_CONFIG_SEED};
use merso_pool_rwa::constants::POOL_STATE_SEED;
use anchor_lang::solana_program::program_option::COption;

use crate::constants::{
    BNPL_STATE_SEED, CUSTOMER_ALLOWED_MINT_SEED, LOAN_SEED, MAX_UNPAYMENTS_BEFORE_LIQUIDATION,
    MIN_SECONDS_BETWEEN_INSTALLMENTS, MIN_SECONDS_BETWEEN_UNPAYMENTS,
};
use crate::error::BnplError;
use crate::events::{RwaLoanLiquidatedByUnpayment, RwaPortionPaid, RwaUnpaymentRecorded};
use crate::helpers::require_master_and_roles;
use crate::state::{BnplLoan, BnplState, CustomerAllowedMint};

/// Mínimo de lamports recomendado en el fee payer (executor), alineado con BNPL legacy.
const MIN_EXECUTOR_LAMPORTS: u64 = 10_000_000;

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

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, borrower: Pubkey, item_id: u64, item_token: Pubkey)]
pub struct PayRwaPortionAutomatic<'info> {
    /// Executor: firma la transacción y paga fees (paridad `fee_payer` en BNPL legacy).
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
    /// CHECK: PDA `roles_state` del master RWA (executor validado en el handler).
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
        constraint = bnpl_state.pool_program == pool_program.key() @ BnplError::WrongPoolProgram,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        mut,
        seeds = [LOAN_SEED, customer_wallet.as_ref(), borrower.as_ref(), &item_id.to_le_bytes()],
        bump = loan.bump,
        constraint = loan.user == borrower @ BnplError::UserMismatch,
        constraint = loan.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = loan.item_token_mint == item_token @ BnplError::InvalidMint,
        constraint = loan.pool_leg_complete @ BnplError::PoolLegIncomplete,
        constraint = !loan.completed @ BnplError::LoanAlreadyCompleted,
        constraint = loan.split_payment > 0 @ BnplError::ItemNotRegistered,
        constraint = loan.last_payment_ts > 0 @ BnplError::ItemNotRegistered,
    )]
    pub loan: Account<'info, BnplLoan>,

    /// `onlyAllowedToken` para el token cobrado (`payUserItemPortion` Solidity).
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
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), borrower.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub user_customer_config: UncheckedAccount<'info>,

    pub token_mint: InterfaceAccount<'info, Mint>,
    pub token_program: Interface<'info, TokenInterface>,

    /// CHECK: ATA del prestatario (`borrower`); mint/delegate validados en el handler.
    #[account(mut)]
    pub user_token_account: UncheckedAccount<'info>,

    /// CHECK: vault SPL del pool para el mint del ítem.
    #[account(mut)]
    pub pool_token_account: UncheckedAccount<'info>,

    /// CHECK: mismo PDA que `bnpl_state` (autoridad delegada en `approve`).
    #[account(
        constraint = delegate.key() == bnpl_state.key() @ BnplError::Unauthorized,
    )]
    pub delegate: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<PayRwaPortionAutomatic>,
    customer_wallet: Pubkey,
    borrower: Pubkey,
    item_id: u64,
    item_token: Pubkey,
) -> Result<()> {
    require!(
        ctx.accounts.fee_payer.to_account_info().lamports() >= MIN_EXECUTOR_LAMPORTS,
        BnplError::InsufficientExecutorBalance
    );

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
    require!(
        ctx.accounts.loan.customer_wallet == customer_wallet,
        BnplError::Unauthorized
    );

    require!(
        ctx.accounts.token_mint.key() == item_token,
        BnplError::InvalidMint
    );
    require_allowed_token_program(&ctx.accounts.token_program.key())?;

    {
        let ud = ctx.accounts.user_token_account.try_borrow_data()?;
        let mint = Pubkey::try_from(&ud[0..32]).map_err(|_| error!(BnplError::TransferFailed))?;
        let owner_pk = Pubkey::try_from(&ud[32..64]).map_err(|_| error!(BnplError::TransferFailed))?;
        require!(mint == item_token, BnplError::TransferFailed);
        require!(owner_pk == borrower, BnplError::TransferFailed);
    }
    {
        let pd = ctx.accounts.pool_token_account.try_borrow_data()?;
        let mint = Pubkey::try_from(&pd[0..32]).map_err(|_| error!(BnplError::TransferFailed))?;
        let owner_pk = Pubkey::try_from(&pd[32..64]).map_err(|_| error!(BnplError::TransferFailed))?;
        require!(mint == item_token, BnplError::TransferFailed);
        require!(owner_pk == ctx.accounts.pool_state.key(), BnplError::TransferFailed);
    }

    let loan = &mut ctx.accounts.loan;
    require!(
        loan.installments_remaining > 0,
        BnplError::NoInstallmentsRemaining
    );

    let amount = loan.split_payment;

    let data = ctx.accounts.user_token_account.try_borrow_data()?;
    let mut d: &[u8] = &data;
    let ta = TokenAccount::try_deserialize_unchecked(&mut d)?;
    drop(data);

    let bnpl_key = ctx.accounts.bnpl_state.key();
    match ta.delegate {
        COption::Some(d) if d == bnpl_key => {}
        _ => return Err(BnplError::InsufficientTokenDelegate.into()),
    }
    require!(
        ta.delegated_amount >= amount,
        BnplError::InsufficientTokenDelegate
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

    let user_bal = spl_token_amount(&ctx.accounts.user_token_account.try_borrow_data()?)?;
    if user_bal < amount {
        require!(
            loan.last_payment_ts == 0 || now - loan.last_payment_ts >= MIN_SECONDS_BETWEEN_UNPAYMENTS,
            BnplError::UnpaymentTooSoon
        );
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
        return Ok(());
    }

    let bump = ctx.accounts.bnpl_state.bump;
    let bnpl_seeds: &[&[u8]] = &[BNPL_STATE_SEED, &[bump]];
    let bnpl_signer: &[&[&[u8]]] = &[bnpl_seeds];

    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.user_token_account.to_account_info(),
                mint: ctx.accounts.token_mint.to_account_info(),
                to: ctx.accounts.pool_token_account.to_account_info(),
                authority: ctx.accounts.bnpl_state.to_account_info(),
            },
            bnpl_signer,
        ),
        amount,
        ctx.accounts.token_mint.decimals,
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
            borrower,
            customer_wallet,
        )?;
    }

    emit!(RwaPortionPaid {
        customer_wallet,
        user: borrower,
        item_id,
        installments_remaining: loan.installments_remaining,
        pool_vault: ctx.accounts.pool_state.key(),
    });
    Ok(())
}
