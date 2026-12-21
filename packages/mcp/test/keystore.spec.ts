import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decryptKeystore, KeystoreError } from '../src/keystore.js';
import { SIGNER_KEY } from './helpers.js';

/** Made with Foundry (`cast wallet import`) from the fixtures' made-up creator key: scrypt n=8192, r=8, p=1. */
const CAST_KEYSTORE = readFileSync(new URL('./fixtures/signer.keystore.json', import.meta.url), 'utf8');
const PASSPHRASE = 'correct horse battery staple';

/** The pbkdf2 test vector of the Web3 Secret Storage definition (password "testpassword"). */
const SPEC_PBKDF2 = JSON.stringify({
  crypto: {
    cipher: 'aes-128-ctr',
    cipherparams: { iv: '6087dab2f9fdbbfaddc31a909735c1e6' },
    ciphertext: '5318b4d5bcd28de64ee5559e671353e16f075ecae9f99c7a79a38af5f869aa46',
    kdf: 'pbkdf2',
    kdfparams: {
      c: 262144,
      dklen: 32,
      prf: 'hmac-sha256',
      salt: 'ae3cd4e7013836a3df6bd7241b12db061dbe2c6785853cce422d148a624ce0bd',
    },
    mac: '517ead924a9d0dc3124507e3393d175ce3ff7c1e96529c6c555ce9e51205e9b2',
  },
  id: '3198bc9c-6672-5ab3-d995-4942343ae5b6',
  version: 3,
});

describe('decryptKeystore', () => {
  it('opens a scrypt keystore written by Foundry', async () => {
    await expect(decryptKeystore(CAST_KEYSTORE, PASSPHRASE)).resolves.toBe(SIGNER_KEY);
  });

  it('opens the pbkdf2 test vector of the keystore definition', async () => {
    await expect(decryptKeystore(SPEC_PBKDF2, 'testpassword')).resolves.toBe(
      '0x7a28b5ba57c53603b0b07b56bba752f7784bf506fa95edc395f5cf6c7514fe9d',
    );
  });

  it('refuses a wrong passphrase without naming it', async () => {
    const error = await decryptKeystore(CAST_KEYSTORE, 'wrong horse').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KeystoreError);
    expect((error as Error).message).toMatch(/passphrase is wrong/);
    expect((error as Error).message).not.toContain('wrong horse');
  });

  it('refuses files that are not version 3 aes-128-ctr keystores', async () => {
    const file = JSON.parse(CAST_KEYSTORE) as { version: number; crypto: Record<string, unknown> };
    await expect(decryptKeystore('not json', PASSPHRASE)).rejects.toThrow(/not JSON/);
    await expect(decryptKeystore(JSON.stringify({ ...file, version: 4 }), PASSPHRASE)).rejects.toThrow(
      /version 3/,
    );
    await expect(
      decryptKeystore(
        JSON.stringify({ ...file, crypto: { ...file.crypto, cipher: 'aes-256-gcm' } }),
        PASSPHRASE,
      ),
    ).rejects.toThrow(/aes-128-ctr/);
    await expect(
      decryptKeystore(JSON.stringify({ ...file, crypto: { ...file.crypto, kdf: 'argon2' } }), PASSPHRASE),
    ).rejects.toThrow(/scrypt or pbkdf2/);
  });

  it('refuses key derivation settings that would take too much memory or time', async () => {
    const file = JSON.parse(CAST_KEYSTORE) as { crypto: { kdfparams: Record<string, unknown> } };
    const withParams = (params: Record<string, unknown>) =>
      JSON.stringify({
        ...file,
        crypto: { ...file.crypto, kdfparams: { ...file.crypto.kdfparams, ...params } },
      });
    await expect(decryptKeystore(withParams({ n: 2 ** 22, r: 8 }), PASSPHRASE)).rejects.toThrow(
      /more memory/,
    );
    await expect(decryptKeystore(withParams({ n: 1000 }), PASSPHRASE)).rejects.toThrow(/power of two/);
    await expect(decryptKeystore(withParams({ dklen: 16 }), PASSPHRASE)).rejects.toThrow(/at least 32/);
  });
});
