/**
 * The Launch API key format: `rvy_live_`, 32 random bytes in base62 (43 characters), then the CRC32 of those characters
 * in base62 (6 characters). The checksum lets secret scanners and the API reject a mistyped or made-up key offline; it is
 * never proof of anything. The API stores only an HMAC of the whole key, plus its displayed prefix and last 4 characters.
 */

export const API_KEY_PREFIX = 'rvy_live_';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SECRET_BYTES = 32;
/** 62^43 > 2^256 > 62^42 */
const SECRET_CHARS = 43;
/** 62^6 > 2^32 */
const CHECKSUM_CHARS = 6;
export const API_KEY_LENGTH = API_KEY_PREFIX.length + SECRET_CHARS + CHECKSUM_CHARS;

/** A well-formed key, anchored (checksum not checked here). */
export const API_KEY_RE = /^rvy_live_[0-9A-Za-z]{49}$/;
/** For secret scanners (GitHub secret scanning and the like): a key inside other text. Add the `g` flag to find them all. */
export const API_KEY_SCAN_RE = /\brvy_live_[0-9A-Za-z]{43}[0-9A-Za-z]{6}\b/;
/** Characters of the secret part shown after the prefix in lists (`rvy_live_7Hq2…`). */
const SHOWN_CHARS = 4;

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3) of an ASCII string. */
export function crc32(text: string): number {
  let crc = 0xffffffff;
  for (let i = 0; i < text.length; i++) {
    crc = (CRC_TABLE[(crc ^ text.charCodeAt(i)) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toBase62(value: bigint, width: number): string {
  let out = '';
  let v = value;
  while (v > 0n) {
    out = BASE62[Number(v % 62n)] + out;
    v /= 62n;
  }
  if (out.length > width) throw new RangeError(`value does not fit in ${width} base62 characters`);
  return out.padStart(width, '0');
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

function checksumOf(secret: string): string {
  return toBase62(BigInt(crc32(secret)), CHECKSUM_CHARS);
}

/**
 * A new API key from `random` (32 bytes). Leave `random` out to use the platform's CSPRNG (Web Crypto, in Node and in
 * browsers). Pass bytes only in tests.
 */
export function generateApiKey(random?: Uint8Array): string {
  const bytes = random ?? globalThis.crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  if (bytes.length !== SECRET_BYTES) throw new RangeError(`an API key takes ${SECRET_BYTES} random bytes`);
  const secret = toBase62(bytesToBigInt(bytes), SECRET_CHARS);
  return `${API_KEY_PREFIX}${secret}${checksumOf(secret)}`;
}

export type ApiKeyFormatError = 'prefix' | 'length' | 'charset' | 'checksum';

/**
 * Why `value` is not a key Revvy could have made, or `null` when it is well formed with a matching checksum. Checked
 * before any lookup, so a junk or mistyped key never reaches the database.
 */
export function apiKeyFormatError(value: string): ApiKeyFormatError | null {
  if (!value.startsWith(API_KEY_PREFIX)) return 'prefix';
  if (value.length !== API_KEY_LENGTH) return 'length';
  if (!API_KEY_RE.test(value)) return 'charset';
  const secret = value.slice(API_KEY_PREFIX.length, API_KEY_PREFIX.length + SECRET_CHARS);
  return value.slice(-CHECKSUM_CHARS) === checksumOf(secret) ? null : 'checksum';
}

export function isWellFormedApiKey(value: string): boolean {
  return apiKeyFormatError(value) === null;
}

/** The start of a key kept and shown in lists: `rvy_live_` and the first 4 characters of the secret. */
export function apiKeyPrefix(key: string): string {
  return key.slice(0, API_KEY_PREFIX.length + SHOWN_CHARS);
}

/** The last 4 characters of a key, kept so its owner can tell keys apart. */
export function apiKeyLast4(key: string): string {
  return key.slice(-4);
}

/** How a stored key is shown: `rvy_live_7Hq2…Ya3k`. Never more of the key than its prefix and last 4. */
export function maskApiKey(prefix: string, last4: string): string {
  return `${prefix}…${last4}`;
}
