use anchor_lang::prelude::*;
use anchor_lang::system_program;
use merso_common::constants::{
    MASTER_SEED, MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED,
};
use merso_common::helpers::try_parse_roles_state_data;
use merso_limits_rwa::constants::{BNPL_CUSTOMER_RELATION_SEED, CUSTOMER_CONFIG_SEED as LIMITS_CUSTOMER_CONFIG_SEED};
use crate::error::BnplError;
use crate::events::NewCustomerAdded;
use crate::helpers::{require_master_and_roles, require_spl_mint_account};
use crate::state::{BnplState, CustomerAllowedMint, CustomerConfig};

use merso_limits_rwa::state::BNPLCustomerRelation;

use crate::constants::{BNPL_STATE_SEED, CUSTOMER_ALLOWED_MINT_SEED, CUSTOMER_CONFIG_SEED};

#[derive(Accounts)]
#[instruction(
    customer_wallet: Pubkey,
    first_item_mint: Pubkey,
    fee_bps_1000: u16,
    customer_daily_limit: u64,
    maximum_user_limit: u64,
)]
pub struct AddNewCustomer<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ BnplError::WrongMasterProgram,
        constraint = merso_master_program.executable @ BnplError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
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
        constraint = bnpl_state.authority == authority.key() @ BnplError::Unauthorized,
        constraint = bnpl_state.limits_program == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    /// CHECK: ejecutable `merso_limits_rwa`.
    #[account(
        constraint = limits_program.key() == MERSO_LIMITS_RWA_PROGRAM_ID @ BnplError::WrongLimitsProgram,
        constraint = limits_program.executable @ BnplError::WrongLimitsProgram
    )]
    pub limits_program: UncheckedAccount<'info>,

    /// CHECK: PDA `bnpl_customer_relation` de límites (creada por CPI `add_customer_to_bnpl`).
    #[account(
        mut,
        seeds = [BNPL_CUSTOMER_RELATION_SEED, bnpl_state.key().as_ref(), customer_wallet.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub bnpl_customer_relation: UncheckedAccount<'info>,

    /// CHECK: PDA `customer_config` de `merso_limits_rwa`.
    #[account(
        mut,
        seeds = [LIMITS_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump,
        seeds::program = limits_program.key()
    )]
    pub limits_customer_config: UncheckedAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + CustomerConfig::LEN,
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump
    )]
    pub customer_config: Account<'info, CustomerConfig>,

    /// CHECK: mint SPL del primer token (guía §14 / §19.3).
    #[account(
        constraint = first_mint_account.key() == first_item_mint @ BnplError::InvalidMint
    )]
    pub first_mint_account: UncheckedAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + CustomerAllowedMint::LEN,
        seeds = [CUSTOMER_ALLOWED_MINT_SEED, customer_wallet.as_ref(), first_item_mint.as_ref()],
        bump
    )]
    pub customer_allowed_mint: Account<'info, CustomerAllowedMint>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<AddNewCustomer>,
    customer_wallet: Pubkey,
    first_item_mint: Pubkey,
    fee_bps_1000: u16,
    customer_daily_limit: u64,
    maximum_user_limit: u64,
) -> Result<()> {
    require!(customer_wallet != Pubkey::default(), BnplError::Unauthorized);
    require!(first_item_mint != Pubkey::default(), BnplError::InvalidMint);
    require!(customer_wallet != first_item_mint, BnplError::InvalidMint);
    require!(
        fee_bps_1000 > 0 && fee_bps_1000 <= 1000,
        BnplError::InvalidCustomerFee
    );
    require!(
        customer_daily_limit > 0 && maximum_user_limit > 0,
        BnplError::InvalidLoanLimit
    );

    require_spl_mint_account(&ctx.accounts.first_mint_account.to_account_info())?;

    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    {
        let data = ctx.accounts.roles_state.try_borrow_data()?;
        let (owner, admins, _) =
            try_parse_roles_state_data(&data).map_err(|_| error!(BnplError::Unauthorized))?;
        let signer = ctx.accounts.authority.key();
        require!(
            signer == owner || admins.iter().any(|a| *a == signer),
            BnplError::Unauthorized
        );
    }

    let bnpl_key = ctx.accounts.bnpl_state.key();

    let rel_ai = ctx.accounts.bnpl_customer_relation.to_account_info();
    if rel_ai.data_len() > 0 {
        let mut data: &[u8] = &rel_ai.try_borrow_data()?;
        let rel = BNPLCustomerRelation::try_deserialize(&mut data)?;
        if rel.active
            && rel.customer_wallet == customer_wallet
            && rel.merso_bnpl == bnpl_key
        {
            return Err(error!(BnplError::CustomerAlreadyRegistered));
        }
    }

    merso_limits_rwa::cpi::add_customer_to_bnpl(
        CpiContext::new(
            ctx.accounts.limits_program.to_account_info(),
            merso_limits_rwa::cpi::accounts::AddCustomerToBnpl {
                signer: ctx.accounts.authority.to_account_info(),
                merso_master_program: ctx.accounts.merso_master_program.to_account_info(),
                master_state: ctx.accounts.master_state.to_account_info(),
                roles_state: ctx.accounts.roles_state.to_account_info(),
                bnpl_customer_relation: ctx.accounts.bnpl_customer_relation.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
            },
        ),
        bnpl_key,
        customer_wallet,
    )?;

    let limits_cfg_space = 8 + merso_limits_rwa::state::CustomerConfig::LEN;
    let rent_limits_cfg = Rent::get()?.minimum_balance(limits_cfg_space);
    let limits_cfg_ai = ctx.accounts.limits_customer_config.to_account_info();
    if limits_cfg_ai.data_is_empty() {
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.authority.to_account_info(),
                    to: ctx.accounts.bnpl_state.to_account_info(),
                },
            ),
            rent_limits_cfg,
        )?;
    }

    let bump = ctx.accounts.bnpl_state.bump;
    let seeds: &[&[u8]] = &[BNPL_STATE_SEED, &[bump]];
    let signer_seeds: &[&[&[u8]]] = &[seeds];

    merso_limits_rwa::cpi::set_customer_and_user_loans_limit(
        CpiContext::new_with_signer(
            ctx.accounts.limits_program.to_account_info(),
            merso_limits_rwa::cpi::accounts::SetCustomerAndUserLoansLimit {
                signer: ctx.accounts.bnpl_state.to_account_info(),
                merso_master_program: ctx.accounts.merso_master_program.to_account_info(),
                master_state: ctx.accounts.master_state.to_account_info(),
                roles_state: ctx.accounts.roles_state.to_account_info(),
                bnpl_customer_relation: ctx.accounts.bnpl_customer_relation.to_account_info(),
                customer_config: ctx.accounts.limits_customer_config.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
            },
            signer_seeds,
        ),
        bnpl_key,
        customer_wallet,
        customer_daily_limit,
        maximum_user_limit,
    )?;

    let cfg = &mut ctx.accounts.customer_config;
    cfg.customer_wallet = customer_wallet;
    cfg.fee_bps_1000 = fee_bps_1000;
    cfg.bump = ctx.bumps.customer_config;

    let allowed = &mut ctx.accounts.customer_allowed_mint;
    allowed.customer_wallet = customer_wallet;
    allowed.mint = first_item_mint;
    allowed.bump = ctx.bumps.customer_allowed_mint;

    emit!(NewCustomerAdded {
        customer_wallet,
        first_item_mint,
        fee_bps_1000,
        customer_daily_limit,
        maximum_user_limit,
    });
    Ok(())
}
