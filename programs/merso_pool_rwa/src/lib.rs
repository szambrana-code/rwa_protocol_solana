use anchor_lang::prelude::*;

declare_id!("3yfqQkNLPoTQ3CmYR4UkeymP3ujyy4tcpXnYQU764cNN");

merso_common::merso_security_txt!("Merso Pool RWA");

#[program]
pub mod merso_pool_rwa {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::TOKEN_PROGRAM_ID;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
