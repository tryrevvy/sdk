import { parseEther } from 'viem';
import { describe, expect, it } from 'vitest';
import { parseEthAmount, RAW_KEY_WARNING, readConfig } from '../src/config.js';
import { API_KEY, SIGNER_KEY } from './helpers.js';

const CAPS_ENV = {
  REVVY_MAX_SPEND_ETH: '0.01',
  REVVY_MAX_DEV_BUY_ETH: '0.005',
  REVVY_MAX_SPEND_ETH_PER_DAY: '0.02',
};

describe('readConfig', () => {
  it('needs the API key and runs unsigned with only the key', () => {
    expect(readConfig({}, '/home/dev')).toEqual({
      ok: false,
      error: expect.stringMatching(/set REVVY_API_KEY/),
    });
    const r = readConfig({ REVVY_API_KEY: API_KEY }, '/home/dev');
    expect(r).toEqual({ ok: true, config: { apiKey: API_KEY, signer: null, signerOff: null }, warnings: [] });
  });

  it('turns the keystore signer on with all three caps and a default state file', () => {
    const r = readConfig(
      {
        REVVY_API_KEY: API_KEY,
        REVVY_SIGNER_KEYSTORE: '/keys/dev.json',
        REVVY_SIGNER_PASSPHRASE: 'pass phrase',
        ...CAPS_ENV,
      },
      '/home/dev',
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.warnings).toEqual([]);
    expect(r.config.signer).toEqual({
      source: { kind: 'keystore', path: '/keys/dev.json', passphrase: 'pass phrase' },
      caps: {
        maxSpendWei: parseEther('0.01'),
        maxDevBuyWei: parseEther('0.005'),
        maxSpendPerDayWei: parseEther('0.02'),
      },
      statePath: '/home/dev/.revvy/mcp-state.json',
      markerPath: '/keys/dev.json.revvy-used',
      resetDailyCap: false,
    });
  });

  it('keeps the signer off, saying why, when a cap is missing or not an amount', () => {
    for (const missing of Object.keys(CAPS_ENV)) {
      const env = { REVVY_API_KEY: API_KEY, REVVY_SIGNER_KEY: SIGNER_KEY, ...CAPS_ENV, [missing]: undefined };
      const r = readConfig(env, '/home/dev');
      if (!r.ok) throw new Error(r.error);
      expect(r.config.signer).toBeNull();
      expect(r.config.signerOff).toContain(missing);
    }
    for (const bad of ['0', '-1', 'ten', '1e18', '0.0000000000000000001']) {
      const r = readConfig(
        { REVVY_API_KEY: API_KEY, REVVY_SIGNER_KEY: SIGNER_KEY, ...CAPS_ENV, REVVY_MAX_SPEND_ETH: bad },
        '/home/dev',
      );
      if (!r.ok) throw new Error(r.error);
      expect(r.config.signer).toBeNull();
      expect(r.config.signerOff).toMatch(/REVVY_MAX_SPEND_ETH must be a positive ETH amount/);
    }
  });

  it('keeps the signer off for a keystore without passphrase, both sources at once, or a malformed raw key', () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ REVVY_SIGNER_KEYSTORE: '/keys/dev.json' }, /needs REVVY_SIGNER_PASSPHRASE/],
      [{ REVVY_SIGNER_KEYSTORE: '/keys/dev.json', REVVY_SIGNER_KEY: SIGNER_KEY }, /not both/],
      [{ REVVY_SIGNER_KEY: '0x1234' }, /not a 32-byte hex private key/],
    ];
    for (const [env, reason] of cases) {
      const r = readConfig({ REVVY_API_KEY: API_KEY, ...CAPS_ENV, ...env }, '/home/dev');
      if (!r.ok) throw new Error(r.error);
      expect(r.config.signer).toBeNull();
      expect(r.config.signerOff).toMatch(reason);
      expect(JSON.stringify(r)).not.toContain('0x1234');
    }
  });

  it('accepts a raw key only with the warning, which never carries the key', () => {
    const r = readConfig(
      {
        REVVY_API_KEY: API_KEY,
        REVVY_SIGNER_KEY: SIGNER_KEY.slice(2),
        ...CAPS_ENV,
        REVVY_STATE_FILE: '/tmp/s.json',
      },
      '/home/dev',
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.config.signer?.source).toEqual({ kind: 'raw', key: SIGNER_KEY });
    expect(r.config.signer?.statePath).toBe('/tmp/s.json');
    // no keystore: the marker that the signer spent sits next to the spend record
    expect(r.config.signer?.markerPath).toBe('/tmp/s.json.used');
    expect(r.warnings).toEqual([RAW_KEY_WARNING]);
    expect(RAW_KEY_WARNING).not.toContain(SIGNER_KEY.slice(2));
  });

  it('resets the daily cap only when REVVY_SIGNER_RESET_DAILY_CAP is 1', () => {
    const base = { REVVY_API_KEY: API_KEY, REVVY_SIGNER_KEY: SIGNER_KEY, REVVY_MAX_SPEND_ETH: '0.01' };
    const caps = { REVVY_MAX_DEV_BUY_ETH: '0.005', REVVY_MAX_SPEND_ETH_PER_DAY: '0.02' };
    const reset = (v?: string) => {
      const vars: Record<string, string> = Object.assign({}, base, caps);
      if (v !== undefined) vars.REVVY_SIGNER_RESET_DAILY_CAP = v;
      const r = readConfig(vars, '/home/dev');
      if (!r.ok) throw new Error(r.error);
      return r.config.signer?.resetDailyCap;
    };
    expect([reset(), reset('0'), reset('true'), reset('1')]).toEqual([false, false, false, true]);
  });

  it('refuses a plain http API URL except on this machine', () => {
    for (const url of ['http://api.revvy.test', 'http://203.0.113.5:3001']) {
      expect(readConfig({ REVVY_API_KEY: API_KEY, REVVY_API_URL: url }, '/home/dev')).toMatchObject({
        ok: false,
        error: expect.stringMatching(/https/),
      });
    }
    for (const url of ['https://api.revvy.test', 'http://localhost:3001', 'http://127.0.0.1:3001']) {
      expect(readConfig({ REVVY_API_KEY: API_KEY, REVVY_API_URL: url }, '/home/dev')).toMatchObject({
        ok: true,
      });
    }
  });

  it('reads the API and RPC URLs', () => {
    const r = readConfig(
      {
        REVVY_API_KEY: API_KEY,
        REVVY_API_URL: 'http://127.0.0.1:3001',
        REVVY_RPC_URL: 'http://127.0.0.1:8545',
      },
      '/home/dev',
    );
    expect(r).toMatchObject({
      ok: true,
      config: { baseUrl: 'http://127.0.0.1:3001', rpcUrl: 'http://127.0.0.1:8545' },
    });
    expect(readConfig({ REVVY_API_KEY: API_KEY, REVVY_RPC_URL: 'ws://x' }, '/home/dev')).toMatchObject({
      ok: false,
    });
  });
});

describe('parseEthAmount', () => {
  it('reads positive decimal ETH amounts only', () => {
    expect(parseEthAmount('0.01')).toBe(10n ** 16n);
    expect(parseEthAmount('1')).toBe(10n ** 18n);
    for (const bad of ['', '0', '0.0', '-0.1', '.5', '1e3', '0x10', '1.0000000000000000001']) {
      expect(parseEthAmount(bad)).toBeNull();
    }
  });
});
