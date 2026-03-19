use anchor_lang::prelude::*;

declare_id!("5ofj3hA4VrEWAiv3cNfoDRiPq5x2kR5zcooRr41hmJ4d");

merso_common::merso_security_txt!("Merso Authorization RWA");

#[program]
pub mod merso_authorization_rwa {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        let _ = merso_common::constants::AUTHORIZATION_USED_DIGEST_SEED;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
