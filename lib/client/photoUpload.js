import { supabase } from './supabase';

const MAX_SIDE_PX = 1600;
const JPEG_QUALITY = 0.85;
const ATTEMPT_TIMEOUT_MS = 45_000;
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 1_000;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image decode failed'));
    };
    image.src = url;
  });
}

/**
 * Re-encode the photo: smaller for mobile networks, and without its metadata
 * (GPS point, device). Always, whatever its size: drawing also applies the
 * rotation kept in the metadata, which the server drops. Any failure, such as a
 * browser that can't decode HEIC, falls back to the original file, and the
 * server cleans or refuses it.
 */
async function prepareForUpload(file) {
  if (typeof document === 'undefined') return file;

  try {
    const image = await loadImage(file);
    const scale = Math.min(1, MAX_SIDE_PX / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    // JPEG has no transparency: without this, transparent parts turn black.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    return blob || file;
  } catch {
    return file;
  }
}

function networkError() {
  const error = new Error('Не удалось загрузить фото: нет связи. Попробуйте ещё раз.');
  error.isNetworkError = true;
  return error;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Upload a photo through the site's server, which checks and cleans it.
 *
 * @param {File|Blob} file
 * @param {{ prefix?: string, territory?: string }} [options] `territory`: the
 *   photo belongs to a resident's report there; the server then decides whether
 *   it is private
 * @returns {Promise<string>} what to send with the report: a public URL, or a
 *   private reference that cannot be opened as a link
 * @throws {Error} with `isNetworkError: true` when retrying later may help
 */
export async function uploadPhoto(file, { prefix = 'report', territory } = {}) {
  const body = await prepareForUpload(file);
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const query = new URLSearchParams({ prefix, ...(territory ? { territory } : {}) });

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let response = null;
    let answer = null;
    try {
      response = await fetch(`/api/photos?${query}`, {
        method: 'POST',
        headers: {
          'Content-Type': body.type || 'application/octet-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body,
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
      answer = await response.json().catch(() => null);
    } catch {
      // No connection or too slow: try again.
    }

    if (response?.ok && answer?.photo) return answer.photo;
    // The server understood and refused (size, format, limit): don't retry.
    if (response && response.status >= 400 && response.status < 500) {
      throw new Error(answer?.error || 'Не удалось загрузить фото.');
    }
    if (attempt < MAX_ATTEMPTS) await wait(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
  }

  throw networkError();
}
