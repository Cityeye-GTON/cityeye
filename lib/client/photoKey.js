const EXTENSION_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function extensionFromName(name) {
  const match = /\.([a-z0-9]{1,5})$/i.exec(String(name ?? ''));
  return match ? match[1].toLowerCase() : null;
}

/**
 * Build a storage key that is always safe. Supabase Storage rejects keys with
 * Cyrillic and many other characters ("Invalid key"), and phone cameras and
 * screenshots routinely produce such names, so the original name is never used.
 */
export function buildPhotoKey({ prefix = 'report', mimeType, fileName, id }) {
  const extension = EXTENSION_BY_MIME[mimeType] ?? extensionFromName(fileName) ?? 'jpg';
  const safePrefix = String(prefix).replace(/[^a-z0-9-]/gi, '-');
  return `${safePrefix}-${id}.${extension}`;
}
