import { type Address, getAddress, isAddress } from 'viem';
import deployments from './deployments.json' with { type: 'json' };

/**
 * The `venueTrust` group of a deployment record: the venue registry the vaults and the burner read their trusted factories
 * from. The group appears once the registry is deployed; until then nothing reads a trust set.
 */
export interface VenueTrustRecord {
  registry: string;
  deployBlock?: number;
}

type TrustRecords = Record<
  string,
  | {
      venueTrust?: Partial<VenueTrustRecord>;
      roleHolders?: { ADMIN?: string[] };
      clankerTaxV3?: { beacon?: string };
      clankerTaxAdopt?: { beacon?: string };
    }
  | undefined
>;

const asAddress = (v: unknown): Address | null =>
  typeof v === 'string' && isAddress(v, { strict: false }) ? getAddress(v) : null;

/** The registry of a deployment record on `chainId`, checksummed; null while none is deployed or the entry is malformed. */
export function venueRegistryAddress(
  chainId: number,
  records: TrustRecords = deployments as TrustRecords,
): Address | null {
  return asAddress(records[String(chainId)]?.venueTrust?.registry);
}

/**
 * The admin Safe of a deployment record: its single ADMIN holder. Null when the record names none or several, so a Safe
 * file is never addressed to a guess.
 */
export function adminSafeAddress(
  chainId: number,
  records: TrustRecords = deployments as TrustRecords,
): Address | null {
  const admins = records[String(chainId)]?.roleHolders?.ADMIN;
  return admins?.length === 1 ? asAddress(admins[0]) : null;
}

/**
 * The Mind vault beacons whose implementations must point at the registry. The any-quote beacon (v2) is not in the
 * deployment record: its address comes from the environment, so the caller passes it in. The v3 and adopt-v5 beacons come
 * from the record. Null when any of the three is missing: a trust set is never read from a partial list.
 */
export function mindBeaconAddresses(
  chainId: number,
  v2Beacon: string | undefined,
  records: TrustRecords = deployments as TrustRecords,
): { v2: Address; v3: Address; adoptV5: Address } | null {
  const entry = records[String(chainId)];
  const v2 = asAddress(v2Beacon);
  const v3 = asAddress(entry?.clankerTaxV3?.beacon);
  const adoptV5 = asAddress(entry?.clankerTaxAdopt?.beacon);
  return v2 && v3 && adoptV5 ? { v2, v3, adoptV5 } : null;
}
