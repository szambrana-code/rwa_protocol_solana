use anchor_lang::prelude::*;

declare_id!("8WSjcAkT3w5D69w22ujSKHigmjM3E5NvzEqwCdEvkKaf");

merso_common::merso_security_txt!("Merso Limits RWA");

#[program]
pub mod merso_limits_rwa {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::helpers::rent_exempt_lamports(0)?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
