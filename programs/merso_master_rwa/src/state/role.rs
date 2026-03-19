use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Owner,
    Admin,
    Executor,
}

impl From<Role> for merso_common::role::Role {
    fn from(r: Role) -> Self {
        match r {
            Role::Owner => merso_common::role::Role::Owner,
            Role::Admin => merso_common::role::Role::Admin,
            Role::Executor => merso_common::role::Role::Executor,
        }
    }
}
