import { stringToBytes } from 'viem';

/**
 * The token's Clanker metadata, built one way everywhere: the v3 launch (backend prepare and the frontend check of
 * the prepared call) and the Manage publish of older tokens. Same bytes in, same bytes out.
 */
export type ClankerSocialPlatform = 'website' | 'x' | 'farcaster' | 'telegram';
export type ClankerSocials = Partial<Record<ClankerSocialPlatform, string | null | undefined>>;

/** Link order in the metadata JSON (the order the token API lists them). */
export const CLANKER_SOCIAL_ORDER: readonly ClankerSocialPlatform[] = [
  'website',
  'x',
  'farcaster',
  'telegram',
];

const SOCIAL_BASE: Partial<Record<ClankerSocialPlatform, string>> = {
  x: 'https://x.com/',
  telegram: 'https://t.me/',
  farcaster: 'https://warpcast.com/',
};

/** Byte bounds the v3 factory enforces on chain (`MAX_IMAGE_BYTES`, `MAX_EXTRA_METADATA_BYTES`). */
export const CLANKER_IMAGE_MAX_BYTES = 512;
export const CLANKER_METADATA_MAX_BYTES = 8192;

/**
 * The Clanker token `metadata` string: description plus links, in the shape Clanker's own interfaces write. A handle
 * may arrive with its @ (the API accepts `@name`); the link never carries it. Full URLs and the website stay as given.
 */
export function clankerMetadataJson(description: string, socials: ClankerSocials): string {
  const links = CLANKER_SOCIAL_ORDER.flatMap((platform) => {
    let value = socials[platform];
    if (!value) return [];
    if (platform !== 'website') value = value.replace(/^@/, '');
    const base = SOCIAL_BASE[platform];
    return [{ platform, url: base && !/^https?:\/\//i.test(value) ? `${base}${value}` : value }];
  });
  return JSON.stringify({ description, socialMediaUrls: links, auditUrls: [] });
}

export interface ClankerMetadataEntry {
  key: 'image' | 'metadata';
  value: string;
}

export interface ClankerMetadataSource {
  /** The public image URL the app shows for the token; null when there is none. */
  imageUrl: string | null;
  description: string;
  socials: ClankerSocials;
}

/** What a Clanker v5 token should carry: the picture URL, then the description and links. A key with no data is left out. */
export function clankerMetadataEntries(a: ClankerMetadataSource): ClankerMetadataEntry[] {
  const out: ClankerMetadataEntry[] = [];
  if (a.imageUrl) out.push({ key: 'image', value: a.imageUrl });
  const hasSocials = Object.values(a.socials).some(Boolean);
  if (a.description.trim() || hasSocials) {
    out.push({ key: 'metadata', value: clankerMetadataJson(a.description, a.socials) });
  }
  return out;
}

/** The v3 launch's `ClankerTaxMetadata`: the same entries, an empty string for a key that is left out. */
export function clankerLaunchMetadata(a: ClankerMetadataSource): { image: string; metadata: string } {
  const entries = clankerMetadataEntries(a);
  return {
    image: entries.find((e) => e.key === 'image')?.value ?? '',
    metadata: entries.find((e) => e.key === 'metadata')?.value ?? '',
  };
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * True when `text` has a UTF-16 half that is not part of a pair (a cut-off emoji). It cannot be written as UTF-8, so it
 * would reach the chain as another character and the call the creator reviewed would no longer match what is signed.
 */
export const hasLoneSurrogate = (text: string): boolean => LONE_SURROGATE.test(text);

/** The message a field shows for text that holds a lone surrogate. */
export const LONE_SURROGATE_MESSAGE = 'Remove the broken emoji or symbol: it cannot be stored.';

/** True when both strings fit the v3 factory's byte bounds (UTF-8). */
export function launchMetadataFits(m: { image: string; metadata: string }): boolean {
  return (
    stringToBytes(m.image).length <= CLANKER_IMAGE_MAX_BYTES &&
    stringToBytes(m.metadata).length <= CLANKER_METADATA_MAX_BYTES
  );
}
