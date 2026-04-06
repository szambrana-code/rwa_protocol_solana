use anchor_lang::prelude::*;

use merso_common::constants::{
    MASTER_SEED, MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID, MERSO_POOL_RWA_PROGRAM_ID,
    ROLES_STATE_SEED,
};
use merso_limits_rwa::constants::{
    BNPL_CUSTOMER_RELATION_SEED, CUSTOMER_CONFIG_SEED, USER_CUSTOMER_CONFIG_SEED,
};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::{AccountDeserialize, InstructionData, ToAccountInfos, ToAccountMetas};
use merso_limits_rwa::state::BNPLCustomerRelation;

use crate::constants::{BNPL_INSTALLMENT_COUNT, BNPL_STATE_SEED, CUSTOMER_ALLOWED_MINT_SEED, LOAN_SEED};
use crate::error::BnplError;
use crate::events::BnplPurchaseOpened;
use crate::helpers::{
    require_master_and_roles, require_spl_mint_account, require_used_digest_matches,
};
use crate::state::{BnplLoan, BnplState, CustomerAllowedMint, CustomerConfig};

#[derive(Accounts)]
#[instruction(
    customer_wallet: Pubkey,
    item_id: u64,
    item_token: Pubkey,
    item_price: u64,
    user_address: Pubkey,
    nonce: u64
)]
pub struct OpenBnplPurchase<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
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
        constraint = bnpl_state.pool_program == MERSO_POOL_RWA_PROGRAM_ID @ BnplError::WrongPoolProgram,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        seeds = [CUSTOMER_ALLOWED_MINT_SEED, customer_wallet.as_ref(), item_token.as_ref()],
        bump = customer_allowed_mint.bump,
        constraint = customer_allowed_mint.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = customer_allowed_mint.mint == item_token @ BnplError::InvalidMint
    )]
    pub customer_allowed_mint: Account<'info, CustomerAllowedMint>,

    /// Cliente registrado en BNPL con fee válido (`onlyAllowedCustomer` en Solidity).
    #[account(
        seeds = [crate::constants::CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = bnpl_customer_config.bump,
        constraint = bnpl_customer_config.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = bnpl_customer_config.fee_bps_1000 > 0 @ BnplError::InvalidCustomerFee,
        constraint = bnpl_customer_config.fee_bps_1000 <= 1000 @ BnplError::InvalidCustomerFee,
    )]
    pub bnpl_customer_config: Account<'info, CustomerConfig>,

    /// CHECK: mint SPL real; anti mint con owner arbitrario (guía §14 / §16.1).
    #[account(
        constraint = item_mint.key() == item_token @ BnplError::InvalidMint
    )]
    pub item_mint: UncheckedAccount<'info>,

    #[account(
        init,
        payer = fee_payer,
        space = 8 + BnplLoan::LEN,
        seeds = [LOAN_SEED, customer_wallet.as_ref(), user_address.as_ref(), &item_id.to_le_bytes()],
        bump
    )]
    pub loan: Account<'info, BnplLoan>,

    /// CHECK: PDA `used_digest` del programa de autorización (creada en la misma tx por `verify_authorization`).
    pub used_digest: UncheckedAccount<'info>,

    /// CHECK: ejecutable `merso_limits_rwa`.
    #[account(
        constraint = limits_program.key() == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = limits_program.executable @ BnplError::WrongLimitsProgram
    )]
    pub limits_program: UncheckedAccount<'info>,

    /// CHECK: PDA `bnpl_customer_relation` de límites; validado en handler.
    #[account(
        seeds = [BNPL_CUSTOMER_RELATION_SEED, bnpl_state.key().as_ref(), customer_wallet.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub bnpl_customer_relation: UncheckedAccount<'info>,

    /// CHECK: PDA `customer_config` de `merso_limits_rwa`.
    #[account(
        mut,
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub customer_config: UncheckedAccount<'info>,

    /// CHECK: PDA `user_customer_config` de límites (puede crearse vía CPI).
    #[account(
        mut,
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), user_address.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub user_customer_config: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<OpenBnplPurchase>,
    customer_wallet: Pubkey,
    item_id: u64,
    item_token: Pubkey,
    item_price: u64,
    user_address: Pubkey,
    nonce: u64,
) -> Result<()> {
    require!(customer_wallet != Pubkey::default(), BnplError::Unauthorized);
    require!(item_token != Pubkey::default(), BnplError::InvalidMint);
    require!(item_price > 0, BnplError::InvalidItemPrice);
    require!(
        ctx.accounts.user.key() == user_address,
        BnplError::UserMismatch
    );
    require!(
        item_price % 8 == 0,
        BnplError::InvalidItemPrice
    );
    require!(item_price % 2 == 0, BnplError::InvalidItemPriceDivisors);
    require!(item_price % 100 == 0, BnplError::InvalidItemPriceDivisors);

    require_spl_mint_account(&ctx.accounts.item_mint.to_account_info())?;

    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    require_used_digest_matches(
        &ctx.accounts.used_digest.to_account_info(),
        &customer_wallet,
        item_id,
        &item_token,
        item_price,
        &user_address,
        nonce,
    )?;

    let bnpl_key = ctx.accounts.bnpl_state.key();
    {
        let data = ctx.accounts.bnpl_customer_relation.try_borrow_data()?;
        let mut d: &[u8] = &data;
        let rel = BNPLCustomerRelation::try_deserialize(&mut d)?;
        require!(rel.active, BnplError::InactiveRelation);
        require!(rel.customer_wallet == customer_wallet, BnplError::InactiveRelation);
        require!(rel.merso_bnpl == bnpl_key, BnplError::InactiveRelation);
    }

    let split_payment = item_price
        .checked_div(8)
        .ok_or(BnplError::InvalidItemPrice)?;
    require!(split_payment > 0, BnplError::InvalidItemPrice);

    let bump = ctx.accounts.bnpl_state.bump;
    let seeds: &[&[u8]] = &[BNPL_STATE_SEED, &[bump]];
    let signer_seeds: &[&[&[u8]]] = &[seeds];

    // CPI sin `CpiContext::to_account_infos()`: ese método añade el programa al final del
    // slice; en algunos runtimes el emparejamiento meta↔info por índice desplaza cuentas y
    // `add_new_loan` puede ver otra cuenta en el slot de `bnpl_customer_relation` (0xbbf).
    let cpi_accounts = merso_limits_rwa::cpi::accounts::AddNewLoan {
        signer: ctx.accounts.bnpl_state.to_account_info(),
        merso_master_program: ctx.accounts.merso_master_program.to_account_info(),
        master_state: ctx.accounts.master_state.to_account_info(),
        roles_state: ctx.accounts.roles_state.to_account_info(),
        bnpl_customer_relation: ctx.accounts.bnpl_customer_relation.to_account_info(),
        customer_config: ctx.accounts.customer_config.to_account_info(),
        user_customer_config: ctx.accounts.user_customer_config.to_account_info(),
        system_program: ctx.accounts.system_program.to_account_info(),
    };
    let ix = anchor_lang::solana_program::instruction::Instruction {
        program_id: ctx.accounts.limits_program.key(),
        accounts: cpi_accounts.to_account_metas(None),
        data: merso_limits_rwa::instruction::AddNewLoan {
            merso_bnpl: bnpl_key,
            customer_wallet,
            user: user_address,
        }
        .data(),
    };
    invoke_signed(&ix, &cpi_accounts.to_account_infos(), signer_seeds)?;

    let now = Clock::get()?.unix_timestamp;
    let loan = &mut ctx.accounts.loan;
    loan.customer_wallet = customer_wallet;
    loan.user = user_address;
    loan.item_id = item_id;
    loan.item_token_mint = item_token;
    loan.item_price = item_price;
    loan.split_payment = split_payment;
    loan.installments_remaining = BNPL_INSTALLMENT_COUNT;
    loan.unpayment_number = 0;
    // Paridad Solidity: primer cobro requiere cooldown desde la compra.
    loan.last_payment_ts = now;
    loan.completed = false;
    loan.pool_withdraw_done = false;
    loan.pool_leg_complete = false;
    loan.bump = ctx.bumps.loan;

    emit!(BnplPurchaseOpened {
        customer_wallet,
        user: user_address,
        item_id,
        item_token,
        item_price,
        split_payment,
    });
    Ok(())
}
