/**
 * Strips the metadata of an image a resident sent as a file: EXIF holds the GPS
 * point where the photo was taken and the device. Telegram's own compressed
 * photo has none, and the site re-encodes through a canvas; a file arrives byte
 * for byte, so the bot drops the metadata blocks before the upload.
 *
 * Byte-level only (Uint8Array, DataView): runs on Cloudflare Workers, no
 * dependencies, no Buffer. Pixels are never touched. Each function returns the
 * cleaned bytes, or null when the file is not the format it claims to be.
 *
 * Note: a JPEG's orientation lives in EXIF, so a phone photo sent as a file may
 * show turned on its side. That is the price of dropping the GPS point.
 */

const toBytes = (input) => (input instanceof Uint8Array ? input : new Uint8Array(input));

function concat(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const ascii = (bytes, start, length) =>
  String.fromCharCode(...bytes.subarray(start, start + length));

/** JPEG segments dropped: APP1 (Exif, XMP), APP13 (Photoshop/IPTC), COM (comment). */
const JPEG_DROP = new Set([0xe1, 0xed, 0xfe]);

/** JPEG: every segment before the image data is copied except the metadata ones. */
export function stripJpegMetadata(input) {
  const bytes = toBytes(input);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const parts = [bytes.subarray(0, 2)];
  let pos = 2;
  while (pos < bytes.length) {
    if (bytes[pos] !== 0xff) return null;
    let markerPos = pos + 1;
    while (markerPos < bytes.length && bytes[markerPos] === 0xff) markerPos += 1; // fill bytes
    if (markerPos >= bytes.length) return null;
    const marker = bytes[markerPos];
    if (marker === 0xd9) {
      parts.push(bytes.subarray(pos, markerPos + 1));
      return concat(parts);
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(bytes.subarray(pos, markerPos + 1));
      pos = markerPos + 1;
      continue;
    }
    if (markerPos + 2 >= bytes.length) return null;
    const length = (bytes[markerPos + 1] << 8) | bytes[markerPos + 2];
    const end = markerPos + 1 + length;
    if (length < 2 || end > bytes.length) return null;
    // Start of scan: the header, then entropy-coded data up to the next real
    // marker (0xFF00 is a stuffed byte, 0xFFD0–D7 a restart). Walking on means
    // later scans keep their tables, metadata between scans is dropped too, and
    // the file is cut at the end of the main image: phones append further images
    // (previews, HDR gain maps) after it, each with its own Exif.
    if (marker === 0xda) {
      let scan = end;
      for (;;) {
        if (scan + 1 >= bytes.length) return null;
        if (bytes[scan] === 0xff) {
          const next = bytes[scan + 1];
          if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
        }
        scan += 1;
      }
      parts.push(bytes.subarray(pos, scan));
      pos = scan;
      continue;
    }
    if (!JPEG_DROP.has(marker)) parts.push(bytes.subarray(pos, end));
    pos = end;
  }
  return null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** PNG chunks dropped: EXIF and the three kinds of text (author, place, software…). */
const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);

/** PNG: chunk by chunk up to IEND, without the metadata chunks. */
export function stripPngMetadata(input) {
  const bytes = toBytes(input);
  if (bytes.length < 8 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [bytes.subarray(0, 8)];
  let pos = 8;
  while (pos + 12 <= bytes.length) {
    const length = view.getUint32(pos);
    const type = ascii(bytes, pos + 4, 4);
    const end = pos + 12 + length;
    if (end > bytes.length) return null;
    if (!PNG_DROP.has(type)) parts.push(bytes.subarray(pos, end));
    pos = end;
    if (type === 'IEND') return concat(parts);
  }
  return null;
}

/** WebP chunks dropped, and their flags in the VP8X header. */
const WEBP_DROP = new Set(['EXIF', 'XMP ']);
const VP8X_EXIF_FLAG = 0x08;
const VP8X_XMP_FLAG = 0x04;

/** WebP (RIFF): without the EXIF and XMP chunks; the RIFF size is written anew. */
export function stripWebpMetadata(input) {
  const bytes = toBytes(input);
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = Math.min(bytes.length, 8 + view.getUint32(4, true));
  const parts = [];
  let pos = 12;
  while (pos + 8 <= riffEnd) {
    const type = ascii(bytes, pos, 4);
    const size = view.getUint32(pos + 4, true);
    const end = pos + 8 + size + (size % 2);
    if (pos + 8 + size > riffEnd) return null;
    if (!WEBP_DROP.has(type)) {
      const chunk = bytes.slice(pos, Math.min(end, riffEnd));
      if (type === 'VP8X' && size >= 1) chunk[8] &= ~(VP8X_EXIF_FLAG | VP8X_XMP_FLAG);
      parts.push(chunk);
    }
    pos = end;
  }
  if (parts.length === 0) return null;
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(bytes.subarray(0, 12), 0);
  out.set(body, 12);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

/** HEIC/HEIF have no simple metadata blocks to drop: the bot asks for a photo instead. */
export const NEEDS_PHOTO_TYPES = new Set(['image/heic', 'image/heif']);

/**
 * The image without its metadata, by its declared type. Null for a type the bot
 * cannot clean (HEIC/HEIF) or bytes that are not that type.
 * @param {ArrayBuffer | Uint8Array} input
 * @param {string} contentType
 * @returns {Uint8Array | null}
 */
export function stripImageMetadata(input, contentType) {
  if (contentType === 'image/jpeg') return stripJpegMetadata(input);
  if (contentType === 'image/png') return stripPngMetadata(input);
  if (contentType === 'image/webp') return stripWebpMetadata(input);
  return null;
}
