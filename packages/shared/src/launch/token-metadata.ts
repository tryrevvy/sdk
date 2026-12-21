import { sha256, stringToBytes } from 'viem';

/** The token fields a launch body carries that its metadata document is made of. */
export interface TokenMetadataFields {
  name: string;
  symbol: string;
  description?: string | undefined;
  socials?:
    | {
        website?: string | undefined;
        x?: string | undefined;
        farcaster?: string | undefined;
        telegram?: string | undefined;
      }
    | undefined;
}

/**
 * The bytes of a token's metadata document (the JSON a launch's `contractURI` points to): name, symbol, description,
 * picture, website as `external_url`, and socials. The same token fields and picture always give the same bytes, so a
 * client can rebuild the document's content-addressed URL and hold the `contractURI` of a prepared launch to it.
 */
export function tokenMetadataBytes(token: TokenMetadataFields, imageUri: string): Uint8Array {
  const doc = {
    name: token.name,
    symbol: token.symbol,
    description: token.description ?? '',
    image: imageUri,
    ...(token.socials?.website ? { external_url: token.socials.website } : {}),
    socials: token.socials ?? {},
  };
  return stringToBytes(JSON.stringify(doc));
}

/** The storage key of a token metadata document: `metadata/<sha256 of its bytes>.json`. */
export function tokenMetadataKey(bytes: Uint8Array): string {
  return `metadata/${sha256(bytes).slice(2)}.json`;
}

/**
 * The public URL a launch's `contractURI` must be for `token` and its picture, when documents are served from `mediaUrl`
 * (the same origin as the token images).
 */
export function tokenMetadataUri(mediaUrl: string, token: TokenMetadataFields, imageUri: string): string {
  return `${mediaUrl.replace(/\/+$/, '')}/${tokenMetadataKey(tokenMetadataBytes(token, imageUri))}`;
}
