import { createDecipheriv, pbkdf2, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { bytesToHex, type Hex, keccak256 } from 'viem';

const scryptAsync = promisify(scrypt) as (
  password: Buffer,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;
const pbkdf2Async = promisify(pbkdf2);

/** Why a keystore could not be opened. The message never carries the passphrase or any key material. */
export class KeystoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeystoreError';
  }
}

/** Bounds on the key derivation, so a crafted file cannot make the server spend gigabytes or minutes opening it. */
const MAX_SCRYPT_MEMORY = 512 * 1024 * 1024;
const MAX_PBKDF2_ROUNDS = 10_000_000;

interface Kdf {
  derive(passphrase: Buffer): Promise<Buffer>;
}

function hexBytes(value: unknown, field: string, length?: number): Buffer {
  if (typeof value !== 'string' || !/^(0x)?[0-9a-fA-F]*$/.test(value) || value.length % 2 !== 0) {
    throw new KeystoreError(`The keystore field ${field} is not hex.`);
  }
  const bytes = Buffer.from(value.replace(/^0x/, ''), 'hex');
  if (length !== undefined && bytes.length !== length) {
    throw new KeystoreError(`The keystore field ${field} must be ${length} bytes.`);
  }
  return bytes;
}

function positiveInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new KeystoreError(`The keystore field ${field} must be a positive whole number.`);
  }
  return value;
}

function readKdf(crypto: Record<string, unknown>): Kdf {
  const params = crypto.kdfparams as Record<string, unknown> | undefined;
  if (!params || typeof params !== 'object') throw new KeystoreError('The keystore has no kdfparams.');
  const dklen = positiveInt(params.dklen, 'kdfparams.dklen');
  if (dklen < 32) throw new KeystoreError('The keystore key length (dklen) must be at least 32 bytes.');
  const salt = hexBytes(params.salt, 'kdfparams.salt');
  if (crypto.kdf === 'scrypt') {
    const n = positiveInt(params.n, 'kdfparams.n');
    const r = positiveInt(params.r, 'kdfparams.r');
    const p = positiveInt(params.p, 'kdfparams.p');
    if ((n & (n - 1)) !== 0 || n < 2)
      throw new KeystoreError('The keystore scrypt cost (n) must be a power of two.');
    const memory = 128 * n * r;
    if (memory > MAX_SCRYPT_MEMORY || p > 16) {
      throw new KeystoreError(
        'The keystore scrypt parameters ask for more memory or time than this server allows.',
      );
    }
    return {
      derive: (passphrase) =>
        scryptAsync(passphrase, salt, dklen, { N: n, r, p, maxmem: memory * 2 + 1024 * 1024 }),
    };
  }
  if (crypto.kdf === 'pbkdf2') {
    if (params.prf !== 'hmac-sha256') throw new KeystoreError('The keystore pbkdf2 must use hmac-sha256.');
    const c = positiveInt(params.c, 'kdfparams.c');
    if (c > MAX_PBKDF2_ROUNDS) throw new KeystoreError('The keystore pbkdf2 round count is too high.');
    return { derive: (passphrase) => pbkdf2Async(passphrase, salt, c, dklen, 'sha256') };
  }
  throw new KeystoreError('The keystore must use the scrypt or pbkdf2 key derivation.');
}

/**
 * Opens an encrypted Ethereum keystore (Web3 Secret Storage v3, as written by geth, Foundry's `cast wallet new`,
 * MetaMask exports and most wallets): derives the key from the passphrase, checks the MAC, and decrypts the private key.
 * A wrong passphrase fails the MAC check; nothing about the passphrase or the key is ever put in an error.
 */
export async function decryptKeystore(json: string, passphrase: string): Promise<Hex> {
  let file: unknown;
  try {
    file = JSON.parse(json);
  } catch {
    throw new KeystoreError('The keystore file is not JSON.');
  }
  if (!file || typeof file !== 'object') throw new KeystoreError('The keystore file is not a keystore.');
  const root = file as Record<string, unknown>;
  if (root.version !== 3) throw new KeystoreError('Only version 3 keystores are supported.');
  const crypto = (root.crypto ?? root.Crypto) as Record<string, unknown> | undefined;
  if (!crypto || typeof crypto !== 'object') throw new KeystoreError('The keystore has no crypto section.');
  if (crypto.cipher !== 'aes-128-ctr') throw new KeystoreError('The keystore cipher must be aes-128-ctr.');
  const iv = hexBytes(
    (crypto.cipherparams as Record<string, unknown> | undefined)?.iv,
    'cipherparams.iv',
    16,
  );
  const ciphertext = hexBytes(crypto.ciphertext, 'ciphertext', 32);
  const mac = hexBytes(crypto.mac, 'mac', 32);
  const kdf = readKdf(crypto);

  const derived = await kdf.derive(Buffer.from(passphrase, 'utf8'));
  const expected = Buffer.from(
    keccak256(Buffer.concat([derived.subarray(16, 32), ciphertext])).slice(2),
    'hex',
  );
  if (!timingSafeEqual(expected, mac)) {
    throw new KeystoreError('The keystore passphrase is wrong, or the keystore file is damaged.');
  }
  const decipher = createDecipheriv('aes-128-ctr', derived.subarray(0, 16), iv);
  const key = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return bytesToHex(key);
}
