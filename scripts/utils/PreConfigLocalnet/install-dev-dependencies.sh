#!/usr/bin/env bash
# Instala Rust, Solana CLI, Anchor y dependencias de sistema para desarrollo Anchor/Solana.
# Uso: chmod +x scripts/install-dev-dependencies.sh && ./scripts/install-dev-dependencies.sh
set -euo pipefail

echo "==> Dependencias de sistema (Debian/Ubuntu)…"
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y \
    build-essential \
    pkg-config \
    libudev-dev \
    llvm \
    libclang-dev \
    protobuf-compiler \
    libssl-dev
else
  echo "    (sin apt-get; instala manualmente: build-essential, pkg-config, libudev-dev, llvm, libclang-dev, protobuf-compiler, libssl-dev)"
fi

echo "==> Instalación unificada Solana (Rust + Solana CLI + Anchor + Node recomendado)…"
# Documentación: https://solana.com/es/docs/intro/installation
curl --proto '=https' --tlsv1.2 -sSfL https://solana-install.solana.workers.dev | bash

echo ""
echo "Reinicia la terminal o ejecuta: source \"\$HOME/.cargo/env\""
echo "Verifica: rustc --version && solana --version && anchor --version && node --version"
