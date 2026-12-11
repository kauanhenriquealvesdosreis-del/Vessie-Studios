/* Runtime Node-compatível em sandbox (Worker + host WASM).
   NÃO é o binário oficial do Node.js: é um host JS/WASM com APIs require('fs'|'path'|'os'|'process'|'crypto'|'buffer')
   executando em Web Worker isolado, com FS virtual passado pela CLI. Começos honestos, sem fingir ser o Node. */

export const NODE_COMPAT_VERSION = 'vessie-node 0.2.0 (compatível, host Worker+WASM)';

export function nodeVersionLines(): string[] {
  return [
    NODE_COMPAT_VERSION,
    'runtime: Web Worker sandbox + módulo WASM embutido',
    'bypassa require(): fs · path · os · process · crypto · buffer (subconjuntos)',
    'uso: node <arquivo.js> · node -e "<codigo>" · node bench',
    'obs.: NÃO é o binário Node.js oficial (WASM do Node não é embutido — ~dezenas de MB e sem ator de rede).',
  ];
}
