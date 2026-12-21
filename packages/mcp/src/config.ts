import { join } from 'node:path';
import { type Hex, parseEther } from 'viem';

/** The local signer's limits, in wei. All three are required before the signer is turned on. */
export interface SpendCaps {
  /** the most one launch transaction may carry (`REVVY_MAX_SPEND_ETH`) */
  maxSpendWei: bigint;
  /** the largest dev buy one launch may make (`REVVY_MAX_DEV_BUY_ETH`) */
  maxDevBuyWei: bigint;
  /** the most the signer may spend over any 24 hours (`REVVY_MAX_SPEND_ETH_PER_DAY`) */
  maxSpendPerDayWei: bigint;
}

export type SignerSource = { kind: 'keystore'; path: string; passphrase: string } | { kind: 'raw'; key: Hex };

export interface SignerConfig {
  source: SignerSource;
  caps: SpendCaps;
  /** the spend record file (`REVVY_STATE_FILE`, `~/.revvy/mcp-state.json` by default) */
  statePath: string;
  /**
   * The marker that this signer has spent: next to the keystore (`<keystore>.revvy-used`), or next to the spend record for
   * a raw key. With it, a spend record deleted after the signer spent stops the signer instead of counting from zero.
   */
  markerPath: string;
  /** `REVVY_SIGNER_RESET_DAILY_CAP=1`: the human starts a new spend record on purpose when the old one is gone or damaged */
  resetDailyCap: boolean;
}

export interface McpConfig {
  apiKey: string;
  /** `REVVY_API_URL`, the Launch API origin; the SDK's default when unset */
  baseUrl?: string;
  /** `REVVY_RPC_URL`, the Base RPC the signer sends through; viem's Base default when unset */
  rpcUrl?: string;
  signer: SignerConfig | null;
  /** why a configured signer is off (a missing cap, a missing passphrase…); the tools then run unsigned */
  signerOff: string | null;
}

export type ConfigResult = { ok: true; config: McpConfig; warnings: string[] } | { ok: false; error: string };

export type Env = Readonly<Record<string, string | undefined>>;

const CAP_VARS = {
  maxSpendWei: 'REVVY_MAX_SPEND_ETH',
  maxDevBuyWei: 'REVVY_MAX_DEV_BUY_ETH',
  maxSpendPerDayWei: 'REVVY_MAX_SPEND_ETH_PER_DAY',
} as const satisfies Record<keyof SpendCaps, string>;

export const RAW_KEY_WARNING =
  'Revvy MCP: REVVY_SIGNER_KEY holds a raw private key in the client config, where any tool that reads files can see it. Use REVVY_SIGNER_KEYSTORE with REVVY_SIGNER_PASSPHRASE instead.';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An https URL, or plain http to this machine only (a local stack). */
function isSafeApiUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return false;
  }
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
}

function value(env: Env, name: string): string | undefined {
  const v = env[name]?.trim();
  return v === undefined || v === '' ? undefined : v;
}

/** A positive ETH amount written as a decimal (`0.01`), in wei; `null` when it is not one. */
export function parseEthAmount(text: string): bigint | null {
  if (!/^\d+(\.\d{1,18})?$/.test(text)) return null;
  const wei = parseEther(text);
  return wei > 0n ? wei : null;
}

function readCaps(env: Env): { caps: SpendCaps } | { off: string } {
  const missing: string[] = [];
  const invalid: string[] = [];
  const caps: Partial<SpendCaps> = {};
  for (const [field, name] of Object.entries(CAP_VARS) as [keyof SpendCaps, string][]) {
    const raw = value(env, name);
    if (raw === undefined) {
      missing.push(name);
      continue;
    }
    const wei = parseEthAmount(raw);
    if (wei === null) invalid.push(name);
    else caps[field] = wei;
  }
  if (missing.length > 0) return { off: `signer mode needs ${missing.join(', ')} (the spend caps, in ETH).` };
  if (invalid.length > 0) {
    return { off: `${invalid.join(', ')} must be a positive ETH amount such as 0.01.` };
  }
  return { caps: caps as SpendCaps };
}

/**
 * Reads the server's settings from the environment. Only the API key is required; without a signer every tool runs in
 * unsigned mode. A signer whose settings are incomplete stays off (the reason is reported) instead of running without
 * its caps. Secrets are never put in an error, a warning or `signerOff`.
 */
export function readConfig(env: Env, homedir: string): ConfigResult {
  const apiKey = value(env, 'REVVY_API_KEY');
  if (!apiKey) {
    return {
      ok: false,
      error: 'Revvy MCP: set REVVY_API_KEY to a Launch API key from the Developers page.',
    };
  }
  const base: McpConfig = { apiKey, signer: null, signerOff: null };
  const baseUrl = value(env, 'REVVY_API_URL');
  if (baseUrl !== undefined) {
    if (!isSafeApiUrl(baseUrl)) {
      return {
        ok: false,
        error:
          'Revvy MCP: REVVY_API_URL must be an https URL (plain http only for localhost and 127.0.0.1): the API key travels with every request.',
      };
    }
    base.baseUrl = baseUrl;
  }
  const rpcUrl = value(env, 'REVVY_RPC_URL');
  if (rpcUrl !== undefined) {
    if (!/^https?:\/\//.test(rpcUrl))
      return { ok: false, error: 'Revvy MCP: REVVY_RPC_URL must be an http(s) URL.' };
    base.rpcUrl = rpcUrl;
  }

  const keystore = value(env, 'REVVY_SIGNER_KEYSTORE');
  const rawKey = value(env, 'REVVY_SIGNER_KEY');
  const warnings: string[] = [];
  if (keystore === undefined && rawKey === undefined) return { ok: true, config: base, warnings };
  const off = (reason: string): ConfigResult => ({
    ok: true,
    config: { ...base, signerOff: reason },
    warnings,
  });

  let source: SignerSource;
  if (keystore !== undefined && rawKey !== undefined) {
    return off('set either REVVY_SIGNER_KEYSTORE or REVVY_SIGNER_KEY, not both.');
  }
  if (keystore !== undefined) {
    const passphrase = env.REVVY_SIGNER_PASSPHRASE;
    if (passphrase === undefined || passphrase === '') {
      return off('REVVY_SIGNER_KEYSTORE needs REVVY_SIGNER_PASSPHRASE.');
    }
    source = { kind: 'keystore', path: keystore, passphrase };
  } else {
    const key = (rawKey as string).startsWith('0x') ? (rawKey as string) : `0x${rawKey}`;
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) return off('REVVY_SIGNER_KEY is not a 32-byte hex private key.');
    source = { kind: 'raw', key: key as Hex };
    warnings.push(RAW_KEY_WARNING);
  }

  const caps = readCaps(env);
  if ('off' in caps) return off(caps.off);
  const statePath = value(env, 'REVVY_STATE_FILE') ?? join(homedir, '.revvy', 'mcp-state.json');
  const markerPath = source.kind === 'keystore' ? `${source.path}.revvy-used` : `${statePath}.used`;
  const resetDailyCap = value(env, 'REVVY_SIGNER_RESET_DAILY_CAP') === '1';
  return {
    ok: true,
    config: { ...base, signer: { source, caps: caps.caps, statePath, markerPath, resetDailyCap } },
    warnings,
  };
}
