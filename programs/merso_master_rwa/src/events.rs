use anchor_lang::prelude::*;

#[event]
pub struct MasterInitialized {
    pub authority: Pubkey,
    pub upgrade_authority: Pubkey,
    pub version: u8,
}

#[event]
pub struct ProtocolToggled {
    pub is_active: bool,
}

#[event]
pub struct RoleGranted {
    pub role: u8,
    pub user: Pubkey,
}

#[event]
pub struct RoleRevoked {
    pub role: u8,
    pub user: Pubkey,
}

#[event]
pub struct AuthorityUpdated {
    pub old_authority: Pubkey,
    pub new_authority: Pubkey,
}

#[event]
pub struct UpgradeAuthorityUpdated {
    pub old_upgrade_authority: Pubkey,
    pub new_upgrade_authority: Pubkey,
}

#[event]
pub struct RolesOwnerUpdated {
    pub old_owner: Pubkey,
    pub new_owner: Pubkey,
}
