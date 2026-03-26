use anchor_lang::prelude::*;

declare_id!("FVad2nFv7uuurZ9scbapFxqweaRELgXrDXMDNWQrcRVm");

merso_common::merso_security_txt!("Merso Upfront RWA");

#[program]
pub mod merso_upfront_rwa {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::ROLES_STATE_SEED;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
