use anchor_lang::prelude::*;

declare_id!("9VpTQZxQRKKo4GC6k825EWMwsd2qyaZ925T8V7qEQrHJ");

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
