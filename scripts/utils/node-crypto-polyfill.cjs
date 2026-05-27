/**
 * Polyfills para @solana-program/program-metadata / @solana/kit en Node 18.
 * Uso: export NODE_OPTIONS="--require $(pwd)/scripts/utils/node-crypto-polyfill.cjs"
 * Recomendado: nvm use 20 (>= 20.18) y omitir este archivo.
 */
const { webcrypto } = require("node:crypto");
const { Event } = require("node:events");

if (typeof globalThis.crypto?.getRandomValues !== "function") {
  globalThis.crypto = webcrypto;
}

if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, eventInitDict = {}) {
      super(type, eventInitDict);
      this.detail = eventInitDict.detail ?? null;
    }
  };
}
