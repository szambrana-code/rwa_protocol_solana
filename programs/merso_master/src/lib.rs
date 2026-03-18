use anchor_lang::prelude::*;

declare_id!("CtRE1pbAZgQtLygaviVKCF1UL8EqmG4Rd6LU1hvUoMpP");

#[program]
pub mod merso_master {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::MASTER_SEED;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
