//! **merso_master (RWA)** — ProtocolMaster on-chain (guía §2.4).

pub mod constants;
pub mod events;
pub mod helpers;
#[allow(ambiguous_glob_reexports)]
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use helpers::{get_master_status, is_admin, is_executor, is_owner};
pub use instructions::*;
pub use state::*;

declare_id!("Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH");

merso_common::merso_security_txt!("Merso Master RWA");

#[program]
pub mod merso_master_rwa {
    use super::*;

    pub fn initialize_master(ctx: Context<InitializeMaster>, version: u8) -> Result<()> {
        instructions::initialize_master::handler(ctx, version)
    }

    pub fn initialize_roles(
        ctx: Context<InitializeRoles>,
        owner: Pubkey,
        admin: Pubkey,
        executor_initial: Pubkey,
    ) -> Result<()> {
        instructions::initialize_roles::handler(ctx, owner, admin, executor_initial)
    }

    /// Solo puede firmar el `RolesState.owner` actual. Útil para pasar el owner al PDA vault de Squads.
    pub fn update_roles_owner(ctx: Context<UpdateRolesOwner>, new_owner: Pubkey) -> Result<()> {
        instructions::update_roles_owner::handler(ctx, new_owner)
    }

    pub fn grant_role(ctx: Context<GrantRole>, role: Role, user: Pubkey) -> Result<()> {
        instructions::grant_role::handler(ctx, role, user)
    }

    pub fn revoke_role(ctx: Context<RevokeRole>, role: Role, user: Pubkey) -> Result<()> {
        instructions::revoke_role::handler(ctx, role, user)
    }

    pub fn pause_protocol(ctx: Context<PauseProtocol>, paused: bool) -> Result<()> {
        instructions::pause_protocol::handler(ctx, paused)
    }

    /// Vista/CPI: falla si el protocolo no está activo. Equivalente a getMasterStatus() == true.
    pub fn assert_master_active(ctx: Context<AssertMasterActive>) -> Result<()> {
        instructions::assert_master_active::handler(ctx)
    }

    /// Vista/CPI: falla si `address` no es owner. Equivalente a require(isOwner(address)).
    pub fn assert_owner(ctx: Context<AssertOwner>, address: Pubkey) -> Result<()> {
        instructions::assert_role::handler_owner(ctx, address)
    }

    /// Vista/CPI: falla si `address` no es admin. Equivalente a require(isAdmin(address)).
    pub fn assert_admin(ctx: Context<AssertAdmin>, address: Pubkey) -> Result<()> {
        instructions::assert_role::handler_admin(ctx, address)
    }

    /// Vista/CPI: falla si `address` no es executor. Equivalente a require(isExecutor(address)).
    pub fn assert_executor(ctx: Context<AssertExecutor>, address: Pubkey) -> Result<()> {
        instructions::assert_role::handler_executor(ctx, address)
    }

    pub fn set_authority(ctx: Context<SetAuthority>, new_authority: Pubkey) -> Result<()> {
        instructions::set_authority::handler(ctx, new_authority)
    }

    pub fn set_upgrade_authority(
        ctx: Context<SetUpgradeAuthority>,
        new_upgrade_authority: Pubkey,
    ) -> Result<()> {
        instructions::set_upgrade_authority::handler(ctx, new_upgrade_authority)
    }

    pub fn set_authority_by_upgrade_authority(
        ctx: Context<SetAuthorityByUpgradeAuthority>,
        new_authority: Pubkey,
    ) -> Result<()> {
        instructions::set_authority_by_upgrade_authority::handler(ctx, new_authority)
    }
}
