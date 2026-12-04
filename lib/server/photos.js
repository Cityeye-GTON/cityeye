/**
 * Photos people send. Every photo goes through here: the file is checked by its
 * bytes, its metadata (GPS point, device) is dropped, and the server decides
 * whether it is private. Nothing is uploaded from the browser directly.
 *
 *   * private: residents' appeal photos, kept as 'appeal-photos/<key>' and
 *     shown to staff through short-lived links;
 *   * public: waste sites and finished work, shown on the residents' site.
 */
import { randomUUID } from 'node:crypto';
import { buildPhotoKey } from '../client/photoKey.js';
import { stripImageMetadata } from '../telegram/stripMetadata.js';

export const PUBLIC_BUCKET = 'reports-images';
export const PRIVATE_BUCKET = 'appeal-photos';
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PRIVATE_REF = /^appeal-photos\/([A-Za-z0-9._-]+)$/;
const SIGNED_URL_SECONDS = 600;

/** The storage key of a private photo, or null when it is not one. */
export function privatePhotoKey(ref) {
  return typeof ref === 'string' ? (PRIVATE_REF.exec(ref)?.[1] ?? null) : null;
}

/** The real type by the first bytes. What the sender claims is not trusted. */
export function sniffImageType(bytes) {
  const at = (offset, ...values) => values.every((value, i) => bytes[offset + i] === value);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** @returns {{ bytes: Uint8Array, type: string } | null} null when it can't be cleaned (HEIC too) */
export function cleanPhoto(input) {
  const source = input instanceof Uint8Array ? input : new Uint8Array(input);
  const type = sniffImageType(source);
  const bytes = type && stripImageMetadata(source, type);
  return bytes ? { bytes, type } : null;
}

/** The body, or null once it is over the limit, whatever Content-Length says. */
export async function readLimited(request, limit = MAX_PHOTO_BYTES) {
  if (Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Store an already cleaned photo. Returns a private reference or a public URL. */
export async function storePhoto(supabase, { bytes, type }, { prefix, isPrivate }) {
  const bucket = isPrivate ? PRIVATE_BUCKET : PUBLIC_BUCKET;
  const key = buildPhotoKey({ prefix, mimeType: type, id: randomUUID() });
  const { error } = await supabase.storage
    .from(bucket)
    .upload(key, bytes, { contentType: type, upsert: false });
  if (error) throw new Error(`upload photo: ${error.message}`);
  return isPrivate
    ? `${PRIVATE_BUCKET}/${key}`
    : supabase.storage.from(bucket).getPublicUrl(key).data.publicUrl;
}

export async function privatePhotoExists(supabase, ref) {
  const key = privatePhotoKey(ref);
  if (!key) return false;
  const { data, error } = await supabase.storage.from(PRIVATE_BUCKET).exists(key);
  return !error && data === true;
}

/**
 * Rows for staff with working photo links. Call only after the role check. A
 * photo that can't be signed is left out; the appeal itself is still shown.
 */
export async function withSignedPhotos(supabase, rows) {
  const keys = [...new Set(rows.map((row) => privatePhotoKey(row.photo_url)).filter(Boolean))];
  if (keys.length === 0) return rows;

  const { data, error } = await supabase.storage
    .from(PRIVATE_BUCKET)
    .createSignedUrls(keys, SIGNED_URL_SECONDS);
  if (error) console.error('[photos] signing failed:', error.message);
  const urls = new Map((data ?? []).map((item) => [item.path, item.signedUrl]));

  return rows.map((row) => {
    const key = privatePhotoKey(row.photo_url);
    return key ? { ...row, photo_url: urls.get(key) || null } : row;
  });
}
