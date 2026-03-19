//! Rol lógico para comprobaciones en common (Owner / Admin / Executor).

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Owner,
    Admin,
    Executor,
}
