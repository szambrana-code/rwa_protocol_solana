use anchor_lang::prelude::*;

/// Marca anti-replay: la existencia de la PDA indica digest consumido.
#[account]
#[derive(Default)]
pub struct UsedDigestMarker {
    pub bump: u8,
}

impl UsedDigestMarker {
    /// Solo el campo `bump` tras el discriminator de Anchor.
    pub const LEN: usize = 1;
}
