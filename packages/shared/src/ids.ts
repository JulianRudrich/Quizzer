// Web Crypto exists in browsers and Node ≥ 19, but this package compiles without DOM or Node
// types, so only the one method in use is described here.
interface RandomSource {
  getRandomValues(array: Uint8Array): Uint8Array;
}

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';

/** Random URL-safe ID, 12 characters (72 bits) by default. Used for rounds, categories and questions. */
export function createId(size = 12): string {
  const source = (globalThis as { crypto?: RandomSource }).crypto;
  if (!source) throw new Error('Web Crypto is not available');
  const bytes = source.getRandomValues(new Uint8Array(size));
  let id = '';
  // 64 symbols: masking with 63 keeps every symbol equally likely.
  for (const byte of bytes) id += ALPHABET[byte & 63];
  return id;
}

/** Join code of a game, e.g. "K7QM2X" (see `JOIN_CODE_ALPHABET`: no 0/O, no 1/I). */
export function createJoinCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const source = (globalThis as { crypto?: RandomSource }).crypto;
  if (!source) throw new Error('Web Crypto is not available');
  const bytes = source.getRandomValues(new Uint8Array(6));
  let code = '';
  // 32 symbols: masking with 31 keeps every symbol equally likely.
  for (const byte of bytes) code += alphabet[byte & 31];
  return code;
}

/** Signature of an ID generator; tests pass a deterministic one. */
export type IdFactory = () => string;
