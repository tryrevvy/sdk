import { Attribution } from 'ox/erc8021';
import { concat, type Hex, isHex } from 'viem';
import { RevvyError } from '../errors/codes.js';

/** Revvy's Base Builder Code, registered on the Base dashboard. Public by design: it only names the app. */
export const BASE_BUILDER_CODE = 'bc_kiz3r1lg';

/**
 * ERC-8021 attribution suffix for {@link BASE_BUILDER_CODE}: the code's ASCII bytes, its length, schema id 0, then the
 * 16-byte `0x8021…` marker. Appended to transaction calldata so Base credits the transaction to Revvy; contracts
 * ignore trailing calldata. Equal to `buildAttributionSuffix([BASE_BUILDER_CODE])` (the shared spec holds both).
 */
export const BUILDER_CODE_SUFFIX: Hex = '0x62635f6b697a3372316c670b0080218021802180218021802180218021';

/** `data` with the builder-code suffix appended. */
export function withBuilderCode(data: Hex): Hex {
  return concat([data, BUILDER_CODE_SUFFIX]);
}

/** A Base Builder Code as the Base dashboard issues it: `bc_` and 8 lowercase letters or digits. */
export const BUILDER_CODE_RE = /^bc_[a-z0-9]{8}$/;

/** ERC-8021 Schema 0 keeps the codes' total length in one byte. */
const MAX_CODES_BYTES = 255;

/** Printable 7-bit ASCII without the comma, which ERC-8021 reserves as the separator between codes. */
const CODE_CHARS = /^[\x21-\x2b\x2d-\x7e]+$/;

/**
 * One ERC-8021 Schema 0 suffix carrying every code in order, so one transaction credits each party. A repeated code is
 * dropped (the first one stays). An empty code, a comma, a non-ASCII character or codes longer than 255 bytes together
 * are refused (`VALIDATION_FAILED`): such a suffix would not decode to the codes it was built from.
 */
export function buildAttributionSuffix(codes: readonly string[]): Hex {
  const unique: string[] = [];
  for (const code of codes) {
    if (!CODE_CHARS.test(code)) {
      throw new RevvyError(
        'VALIDATION_FAILED',
        'A builder code is printable ASCII without commas or spaces.',
        { code },
      );
    }
    if (!unique.includes(code)) unique.push(code);
  }
  if (unique.length === 0) {
    throw new RevvyError('VALIDATION_FAILED', 'An attribution suffix needs at least one builder code.');
  }
  const bytes = unique.join(',').length;
  if (bytes > MAX_CODES_BYTES) {
    throw new RevvyError(
      'VALIDATION_FAILED',
      `Builder codes take at most ${MAX_CODES_BYTES} bytes together.`,
      {
        bytes,
      },
    );
  }
  return Attribution.toDataSuffix({ codes: unique });
}

/**
 * The suffix a launch prepared with an API key carries: Revvy's code first, then the project's own code. The project code
 * is left out when it is absent or the same as Revvy's, so a launch is never credited twice to one code.
 */
export function launchAttributionSuffix(projectCode: string | null | undefined): Hex {
  return projectCode && projectCode !== BASE_BUILDER_CODE
    ? buildAttributionSuffix([BASE_BUILDER_CODE, projectCode])
    : BUILDER_CODE_SUFFIX;
}

/**
 * The builder codes an ERC-8021 suffix at the end of `data` names (Schema 0 or 1), in order; `null` when `data` carries
 * no readable suffix. One decoder for the API, the SDK and the on-chain proof, so they cannot disagree.
 */
export function readAttributionCodes(data: string): string[] | null {
  if (!isHex(data, { strict: true })) return null;
  try {
    const decoded = Attribution.fromData(data);
    if (!decoded || !('codes' in decoded) || !decoded.codes) return null;
    // the decoder clamps a length byte that points before the start of the data: only a suffix that encodes back to the
    // same bytes at the end of `data` is a real one
    const suffix = Attribution.toDataSuffix(decoded);
    return data.toLowerCase().endsWith(suffix.slice(2).toLowerCase()) ? [...decoded.codes] : null;
  } catch {
    return null;
  }
}
