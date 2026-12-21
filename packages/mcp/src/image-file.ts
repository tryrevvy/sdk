import { open } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { McpRefusal } from './results.js';

/** The Launch API takes token images up to 2 MB. */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

/** The image type the first bytes say, or `null` for anything that is not a PNG, JPG, GIF or WebP. */
export function sniffImage(bytes: Uint8Array): 'png' | 'jpeg' | 'gif' | 'webp' | null {
  const at = (i: number) => bytes[i] ?? -1;
  const ascii = (from: number, text: string) => [...text].every((c, i) => at(from + i) === c.charCodeAt(0));
  if (at(0) === 0x89 && ascii(1, 'PNG\r\n\x1a\n')) return 'png';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp';
  return null;
}

/**
 * Reads a local token image for upload. Only a regular file with an image extension, at most 2 MB, whose bytes are a
 * PNG, JPG, GIF or WebP is read and sent: an agent cannot use the upload to send any other local file anywhere.
 */
export async function readImageFile(path: string): Promise<{ bytes: Uint8Array; filename: string }> {
  const full = resolve(path);
  const ext = extname(full).toLowerCase();
  if (!EXTENSIONS.has(ext)) {
    throw new McpRefusal('IMAGE_FILE_INVALID', 'The file is not a .png, .jpg, .jpeg, .webp or .gif image.');
  }
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(full, 'r');
  } catch {
    throw new McpRefusal('IMAGE_FILE_INVALID', 'The image file cannot be opened.');
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new McpRefusal('IMAGE_FILE_INVALID', 'The image path is not a file.');
    if (info.size === 0 || info.size > IMAGE_MAX_BYTES) {
      throw new McpRefusal(
        'IMAGE_FILE_INVALID',
        info.size === 0 ? 'The image is empty.' : 'The image is larger than 2 MB.',
      );
    }
    const bytes = new Uint8Array(info.size);
    const { bytesRead } = await handle.read(bytes, 0, info.size, 0);
    const read = bytes.subarray(0, bytesRead);
    if (sniffImage(read) === null) {
      throw new McpRefusal('IMAGE_FILE_INVALID', 'The file is not a PNG, JPG, WebP or GIF image.');
    }
    return { bytes: read, filename: full.split(/[\\/]/).pop() ?? 'image' };
  } finally {
    await handle.close();
  }
}
