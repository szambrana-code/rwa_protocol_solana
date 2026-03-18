use anchor_lang::prelude::*;

declare_id!("CGev5ZJyLT6kL7bwTPgMsQcJsKian8ECd2T3EhqccadJ");

#[program]
pub mod merso_bnpl {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::MAX_PAYMENT_NUMBER;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
