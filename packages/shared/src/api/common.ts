import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import { LIST_PAGE_SIZE, MAX_PAGE_LIMIT } from '../constants/defaults.js';
import { API_ERROR_CODES } from '../errors/codes.js';
import { RECEIPT_TYPES } from '../receipt-types.js';
import { SKIP_REASONS } from '../skip-reasons.js';
import { API_FALLBACK_KINDS, API_LINE_KINDS } from '../types/config.js';

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HEX32_RE = /^0x[0-9a-fA-F]{64}$/;
const HEX_DATA_RE = /^0x(?:[0-9a-fA-F]{2})*$/;

/** True for an EIP-55 checksummed address (digits-only addresses count; all-lowercase does not). */
export function isChecksummedAddress(value: string): boolean {
  if (!ADDRESS_RE.test(value)) return false;
  try {
    return getAddress(value) === value;
  } catch {
    return false;
  }
}

/** Address in responses: always EIP-55 checksummed. */
export const addressSchema = z
  .string()
  .regex(ADDRESS_RE)
  .refine(isChecksummedAddress, 'must be an EIP-55 checksummed address')
  .meta({
    id: 'Address',
    description: 'EIP-55 checksummed address',
    example: '0x4444444444444444444444444444444444444444',
  });

/** Address in requests: lowercase or correctly checksummed (a wrong mixed-case checksum is rejected). */
export const addressInputSchema = z
  .string()
  .regex(ADDRESS_RE)
  .refine((v) => isAddress(v), 'must be a valid address (lowercase or EIP-55 checksummed)')
  .meta({ id: 'AddressInput', description: 'Address, lowercase or EIP-55 checksummed' });

export const hex32Schema = z.string().regex(HEX32_RE).meta({ id: 'Hex32', description: '32-byte hex value' });
export const txHashSchema = hex32Schema.meta({ id: 'TxHash', description: 'Transaction hash' });
export const hexDataSchema = z
  .string()
  .regex(HEX_DATA_RE)
  .meta({ id: 'HexBytes', description: 'Hex-encoded bytes' });

/** Token amount in base units: decimal string, never a JS number. */
export const baseUnitsSchema = z
  .string()
  .regex(/^\d+$/)
  .max(78)
  .meta({ id: 'BaseUnits', description: 'Token amount in base units, decimal string' });
/** Non-negative USD / percentage value as a decimal string. */
export const usdSchema = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .meta({ id: 'DecimalString', description: 'Non-negative decimal string' });
export const signedDecimalSchema = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/)
  .meta({ id: 'SignedDecimalString', description: 'Signed decimal string' });

export const isoDateTimeSchema = z.iso.datetime();
export const isoDateSchema = z.iso.date();
export const indexedBlockSchema = z
  .number()
  .int()
  .nonnegative()
  .meta({ description: 'Latest block the indexer has processed' });

export const lineKindSchema = z.enum(API_LINE_KINDS);
export const fallbackKindSchema = z.enum(API_FALLBACK_KINDS);
export const receiptTypeSchema = z.enum(RECEIPT_TYPES);
export const skipReasonSchema = z.enum(SKIP_REASONS);
export const runOutcomeSchema = z.enum(['executed', 'skipped', 'failed']);
export const periodSchema = z.enum(['24h', '7d', '30d', 'all']);

/** Mirrors `LAUNCH_STATUSES` / `VAULT_STATUSES` (db/enums.ts; a spec keeps them in sync). */
export const launchStatusSchema = z.enum([
  'pending_tx',
  'confirming',
  'live',
  'failed',
  'expired',
  'vault_made',
  'handed_over',
]);
export const vaultStatusSchema = z.enum(['active', 'paused', 'detached']);

/** `launch`: a token Revvy launched. `connect`: a token launched on Clanker elsewhere whose fee rights went to a Revvy adopt vault. */
export const tokenOriginSchema = z.enum(['launch', 'connect']);

/** Where a token's fees go when its program pool no longer gets them. */
export const FUNDING_CAUSES = ['moved_pool', 'moved_creator', 'ended'] as const;

/**
 * "Programs not funded", one language on every surface. `fundingStopped` is true while the vault no longer pays its program
 * pool (the treasury moved, or the pot ended); the rest says why and since when.
 *  - `moved_pool`: the treasury now pays another pot (`newPool`) the vault made.
 *  - `moved_creator`: the treasury was pointed at a wallet, not at a pot. It is the wallet the creator or the admin chose; when
 *    the vault's creator changed since, it is no longer the creator's wallet, so compare it with the creator before saying so.
 *  - `ended`: the pot ended (a stale flush); `since` is the last activity of the pot.
 * Absent on a token without a program pool.
 */
export const fundingFields = {
  fundingStopped: z.boolean(),
  fundingCause: z.enum(FUNDING_CAUSES).nullable().optional(),
  since: isoDateTimeSchema.nullable().optional(),
  newPool: addressSchema.nullable().optional(),
};

/** `?limit=&cursor=`; the default page size differs per endpoint. */
export function paginationQuery(defaultLimit: number = LIST_PAGE_SIZE) {
  return z.object({
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(defaultLimit),
    cursor: z.string().min(1).max(512).optional(),
  });
}

/** Comma-separated query value validated against a closed set (`?type=burn,swap`). */
export function csvEnum<const T extends readonly [string, ...string[]]>(values: T) {
  return z
    .string()
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(values)).min(1))
    .meta({ description: `Comma-separated list of: ${values.join(', ')}` });
}

/** `{ data, nextCursor, indexedBlock }` list envelope. */
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    data: z.array(item),
    nextCursor: z.string().nullable(),
    indexedBlock: indexedBlockSchema,
  });
}

export const addressParamsSchema = z.object({ address: addressInputSchema });
export const tokenParamsSchema = z.object({ token: addressInputSchema });

export const errorCodeSchema = z.enum(API_ERROR_CODES as [string, ...string[]]);
export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

/** `{ code, message, retryable? }` stored on failed launches (codes here are state codes, e.g. `wallet_rejected`). */
export const stateErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean().optional(),
});
