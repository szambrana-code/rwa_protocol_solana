use anchor_lang::prelude::*;

declare_id!("C16m15JbskSDxEXybbY2PetBitd9wN9A1DSyuVT3D2fD");

#[program]
pub mod merso_upfront {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::ROLES_STATE_SEED;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
