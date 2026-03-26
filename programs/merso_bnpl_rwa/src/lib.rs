use anchor_lang::prelude::*;

declare_id!("2HuQzZfPGK2fqkTyiMcVk9oxHXr1PCYBQnRBnq6nJqAh");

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
