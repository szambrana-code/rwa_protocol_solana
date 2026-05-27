use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token_interface::{self, Mint, TransferChecked};

use merso_common::constants::{MASTER_SEED, MERSO_POOL_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::{UPFRONT_CUSTOMER_SEED, UPFRONT_STATE_SEED};
use crate::error::UpfrontError;
use crate::events::ItemSold;
use crate::helpers::{
    require_allowed_token_program, require_canonical_associated_token_address,
    require_master_and_roles, require_mint_and_token_accounts_program, require_nonzero_pubkey,
    require_spl_mint_account, require_used_digest_matches,
};
use crate::state::{UpfrontCustomer, UpfrontState};

/// Layout base SPL Token / Token-2022 (mint, owner, amount…).
fn spl_token_mint_owner_amount(data: &[u8]) -> Result<(Pubkey, Pubkey, u64)> {
    require!(data.len() >= 72, UpfrontError::TransferFailed);
    let mint = Pubkey::try_from(&data[0..32]).map_err(|_| error!(UpfrontError::TransferFailed))?;
    let owner = Pubkey::try_from(&data[32..64]).map_err(|_| error!(UpfrontError::TransferFailed))?;
    let amount = u64::from_le_bytes(
        data[64..72]
            .try_into()
            .map_err(|_| error!(UpfrontError::TransferFailed))?,
    );
    Ok((mint, owner, amount))
}

/// Paridad Solidity `buyItemFrom`: `onlyNotStopped` (`require_master_and_roles` + `!is_stopped`),
/// `nonReentrant` no aplica igual en Solana (el runtime no permite reentrada A→B→A en una misma invocación;
/// componer con otras instrucciones en la misma tx sigue siendo atómico).
/// `InvalidCustomer` / `InvalidItemPrice` / firma → `used_digest` + `InvalidUsedDigest`.
#[derive(Accounts)]
#[instruction(
    customer_wallet: Pubkey,
    item_id: u64,
    item_price: u64,
    user_address: Pubkey,
    item_token: Pubkey,
    nonce: u64,
)]
pub struct BuyItemFrom<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID @ UpfrontError::WrongMasterProgram,
        constraint = merso_master_program.executable @ UpfrontError::WrongMasterProgram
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
        seeds = [UPFRONT_STATE_SEED],
        bump = upfront_state.bump,
        constraint = !upfront_state.is_stopped @ UpfrontError::TemporaryStopped
    )]
    pub upfront_state: Account<'info, UpfrontState>,

    #[account(
        seeds = [UPFRONT_CUSTOMER_SEED, customer_wallet.as_ref()],
        bump = customer.bump,
        constraint = customer.customer_key == customer_wallet @ UpfrontError::InvalidCustomer
    )]
    pub customer: Account<'info, UpfrontCustomer>,

    /// CHECK: mint SPL; validado en handler (`item_mint.key() == item_token`).
    #[account(mut)]
    pub item_mint: UncheckedAccount<'info>,

    /// CHECK: PDA `used_digest` creada en la misma transacción por `verify_authorization`.
    pub used_digest: UncheckedAccount<'info>,

    /// CHECK: ATA del usuario; mint/owner validados en handler.
    #[account(mut)]
    pub user_token_account: UncheckedAccount<'info>,

    /// CHECK: ATA del `payout_wallet`; validado en handler.
    #[account(mut)]
    pub customer_token_account: UncheckedAccount<'info>,

    /// CHECK: ejecutable `merso_pool_rwa` (fee vía CPI `transfer_tokens_to_pool`, paridad BNPL).
    #[account(
        constraint = pool_program.key() == MERSO_POOL_RWA_PROGRAM_ID @ UpfrontError::WrongPoolProgram,
        constraint = pool_program.executable @ UpfrontError::WrongPoolProgram
    )]
    pub pool_program: UncheckedAccount<'info>,

    #[account(
        seeds = [merso_pool_rwa::constants::POOL_STATE_SEED],
        bump = pool_state.bump,
        seeds::program = pool_program.key()
    )]
    pub pool_state: Account<'info, merso_pool_rwa::state::PoolState>,

    /// CHECK: vault SPL del pool para `item_token` (ATA canónica de `pool_state`); fee Merso.
    #[account(mut)]
    pub pool_token_account: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub associated_token_program: Program<'info, AssociatedToken>,

    /// CHECK: SPL Token o Token-2022 ejecutable; `Interface<TokenInterface>` puede disparar
    /// Anchor 3008 (`InvalidProgramId`) en algunas combinaciones runtime/Anchor aunque la clave sea correcta.
    /// La lógica permitida está en `require_allowed_token_program` + `require_mint_and_token_accounts_program`.
    pub token_program: UncheckedAccount<'info>,
}

/// Compra al contado: validaciones §14.1 / §16.1–16.2 de la guía del repo (mint SPL, token program
/// coherente, ATAs canónicos, `used_digest`, aritmética `checked_*`).
pub fn handler(
    ctx: Context<BuyItemFrom>,
    customer_wallet: Pubkey,
    item_id: u64,
    item_price: u64,
    user_address: Pubkey,
    item_token: Pubkey,
    nonce: u64,
) -> Result<()> {
    require_nonzero_pubkey(&customer_wallet)?;
    require_nonzero_pubkey(&item_token)?;
    require_nonzero_pubkey(&user_address)?;
    require!(
        ctx.accounts.customer.payout_wallet != Pubkey::default(),
        UpfrontError::InvalidCustomer
    );

    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require!(
        ctx.accounts.user.key() == user_address,
        UpfrontError::UserMismatch
    );
    require!(item_price > 0, UpfrontError::InvalidItemPrice);
    require!(
        ctx.accounts.item_mint.key() == item_token,
        UpfrontError::InvalidMint
    );
    require_spl_mint_account(&ctx.accounts.item_mint.to_account_info())?;
    let token_program_key = ctx.accounts.token_program.key();
    require!(
        ctx.accounts.token_program.executable,
        UpfrontError::InvalidTokenProgram
    );
    require_allowed_token_program(&token_program_key)?;
    require_mint_and_token_accounts_program(
        &ctx.accounts.item_mint.to_account_info(),
        &token_program_key,
        &[
            &ctx.accounts.user_token_account.to_account_info(),
            &ctx.accounts.customer_token_account.to_account_info(),
            &ctx.accounts.pool_token_account.to_account_info(),
        ],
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

    let payout = ctx.accounts.customer.payout_wallet;

    let mint_ai = ctx.accounts.item_mint.to_account_info();
    let mut mint_data: &[u8] = &mint_ai.try_borrow_data()?;
    let mint_decimals = Mint::try_deserialize(&mut mint_data)?.decimals;

    {
        let d = ctx.accounts.user_token_account.try_borrow_data()?;
        let (mint, owner, _) = spl_token_mint_owner_amount(&d)?;
        require!(mint == item_token, UpfrontError::TransferFailed);
        require!(owner == ctx.accounts.user.key(), UpfrontError::TransferFailed);
    }
    {
        let d = ctx.accounts.customer_token_account.try_borrow_data()?;
        let (mint, owner, _) = spl_token_mint_owner_amount(&d)?;
        require!(mint == item_token, UpfrontError::TransferFailed);
        require!(owner == payout, UpfrontError::TransferFailed);
    }
    {
        let d = ctx.accounts.pool_token_account.try_borrow_data()?;
        let (mint, owner, _) = spl_token_mint_owner_amount(&d)?;
        require!(mint == item_token, UpfrontError::TransferFailed);
        require!(
            owner == ctx.accounts.pool_state.key(),
            UpfrontError::TransferFailed
        );
    }

    merso_pool_rwa::helpers::require_allowed_spl_token_program(&token_program_key)
        .map_err(|_| error!(UpfrontError::InvalidTokenProgram))?;
    merso_pool_rwa::helpers::require_pool_token_account_is_canonical_vault(
        &ctx.accounts.pool_state.key(),
        &item_token,
        &ctx.accounts.pool_token_account.key(),
        &token_program_key,
    )
    .map_err(|_| error!(UpfrontError::InvalidPoolVault))?;

    require_canonical_associated_token_address(
        &ctx.accounts.user.key(),
        &item_token,
        &token_program_key,
        &ctx.accounts.user_token_account.key(),
    )?;
    require_canonical_associated_token_address(
        &payout,
        &item_token,
        &token_program_key,
        &ctx.accounts.customer_token_account.key(),
    )?;

    let fee_bps = ctx.accounts.customer.fee_bps_1000;
    let merso_amount = (item_price as u128)
        .checked_mul(fee_bps as u128)
        .ok_or(UpfrontError::InvalidItemPrice)?
        .checked_div(1000)
        .ok_or(UpfrontError::InvalidItemPrice)? as u64;
    let customer_amount = item_price
        .checked_sub(merso_amount)
        .ok_or(UpfrontError::InvalidItemPrice)?;

    let user_bal = {
        let d = ctx.accounts.user_token_account.try_borrow_data()?;
        spl_token_mint_owner_amount(&d)?.2
    };
    require!(user_bal >= item_price, UpfrontError::TransferFailed);

    if merso_amount > 0 {
        merso_pool_rwa::cpi::transfer_tokens_to_pool(
            CpiContext::new(
                ctx.accounts.pool_program.to_account_info(),
                merso_pool_rwa::cpi::accounts::TransferTokensToPool {
                    sender: ctx.accounts.user.to_account_info(),
                    pool_state: ctx.accounts.pool_state.to_account_info(),
                    token_mint: ctx.accounts.item_mint.to_account_info(),
                    token_program: ctx.accounts.token_program.to_account_info(),
                    sender_token_account: ctx.accounts.user_token_account.to_account_info(),
                    pool_token_account: ctx.accounts.pool_token_account.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                    associated_token_program: ctx
                        .accounts
                        .associated_token_program
                        .to_account_info(),
                },
            ),
            item_token,
            merso_amount,
        )?;
    }

    if customer_amount > 0 {
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.user_token_account.to_account_info(),
                    mint: ctx.accounts.item_mint.to_account_info(),
                    to: ctx.accounts.customer_token_account.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            customer_amount,
            mint_decimals,
        )?;
    }

    emit!(ItemSold {
        customer_wallet,
        item_id,
        user_address,
        item_price,
    });
    Ok(())
}
