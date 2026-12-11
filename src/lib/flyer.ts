/** Flyers uploaded from /admin: the browser resizes them first, so 2 MB is plenty. */
export const MAX_FLYER_BYTES = 2 * 1024 * 1024;

export const FLYER_TYPE_ERROR = "La imagen tiene que ser JPG, PNG o WebP";
export const FLYER_SIZE_ERROR = "La imagen pesa más de 2 MB";

/** Base64 (as sent by the panel) to bytes; null when it is not valid base64. */
export function decodeBase64(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Image type from the file's first bytes, never from what the client claims.
 * Only formats a browser shows as a plain picture: no SVG (it can carry scripts).
 */
export function imageType(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // "RIFF" .... "WEBP"
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}
