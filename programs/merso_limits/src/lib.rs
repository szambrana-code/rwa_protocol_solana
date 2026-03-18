use anchor_lang::prelude::*;

declare_id!("CN4qLmYNvaG3L38sS1hUMRJ2sNZPtJQot8Ld1jFadgvo");

#[program]
pub mod merso_limits {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::helpers::rent_exempt_lamports(0)?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
