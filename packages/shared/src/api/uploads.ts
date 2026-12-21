import { z } from 'zod';

/** `multipart/form-data` with a single `file` part (PNG/JPG/WebP/GIF, up to 2 MB). */
export const uploadImageBodySchema = z.object({
  file: z.string().meta({ format: 'binary' }),
});
export const uploadImageResponseSchema = z.object({
  imageId: z.string().min(1),
  url: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
