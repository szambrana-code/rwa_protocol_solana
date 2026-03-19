use anchor_lang::prelude::*;

declare_id!("3YWpmNgfep2Wsxa8Si7KQrnTMmTTmBUKnnYXecK95er4");

merso_common::merso_security_txt!("Merso BNPL RWA");

#[program]
pub mod merso_bnpl_rwa {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::MAX_PAYMENT_NUMBER;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
