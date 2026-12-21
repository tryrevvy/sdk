import { aeroClVenue } from './aero-cl.js';
import { pancakeV3Venue } from './pancake-v3.js';
import type { VenueKind, VenueModule } from './types.js';
import { uniV3Venue } from './uni-v3.js';

export { PANCAKE_V3_FEE_TIERS } from './pancake-v3.js';
export * from './types.js';
export { UNI_V3_FEE_TIERS } from './uni-v3.js';

export const VENUES: Readonly<Record<VenueKind, VenueModule>> = {
  'aero-cl': aeroClVenue,
  'uni-v3': uniV3Venue,
  'pancake-v3': pancakeV3Venue,
};

export const VENUE_KINDS = Object.keys(VENUES) as VenueKind[];

/**
 * Ordinal of each kind in the Solidity venue enum (`NONE = 0`). Pinned by a test: reordering here without the library
 * would make the chain read a different venue.
 */
export const VENUE_ORDINAL: Readonly<Record<VenueKind, number>> = {
  'aero-cl': 1,
  'uni-v3': 2,
  'pancake-v3': 3,
};

export function venueOfOrdinal(ordinal: number): VenueKind | null {
  return VENUE_KINDS.find((k) => VENUE_ORDINAL[k] === ordinal) ?? null;
}

export function venueModule(kind: VenueKind): VenueModule {
  const m = VENUES[kind];
  if (!m) throw new Error(`unknown venue kind ${String(kind)}`);
  return m;
}
