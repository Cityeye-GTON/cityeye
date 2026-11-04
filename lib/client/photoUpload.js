import { supabase } from './supabase';
import { buildPhotoKey } from './photoKey';

const BUCKET = 'reports-images';
const MAX_SIDE_PX = 1600;
const COMPRESS_ABOVE_BYTES = 1_500_000;
const JPEG_QUALITY = 0.85;
const ATTEMPT_TIMEOUT_MS = 45_000;
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 1_000;

// randomUUID exists only on https and localhost; a phone on the local network has neither.
function randomId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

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
 * Shrink large photos so uploads survive mobile networks. Any failure, such
 * as a browser that can't decode HEIC, falls back to the original file.
 */
async function compressForUpload(file) {
  if (typeof document === 'undefined') return file;

  try {
    const image = await loadImage(file);
    const largestSide = Math.max(image.width, image.height);
    if (largestSide <= MAX_SIDE_PX && file.size <= COMPRESS_ABOVE_BYTES) return file;

    const scale = Math.min(1, MAX_SIDE_PX / largestSide);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

function networkError() {
  const error = new Error('Не удалось загрузить фото: нет связи. Попробуйте ещё раз.');
  error.isNetworkError = true;
  return error;
}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(networkError()), ATTEMPT_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function httpStatus(error) {
  const status = Number(error?.statusCode ?? error?.status);
  return Number.isFinite(status) ? status : null;
}

/**
 * Upload a photo and return its public URL.
 *
 * Retries use the same key, so a retry after a response was lost gets 409 from
 * Storage, which means the first attempt actually succeeded.
 *
 * @param {File|Blob} file
 * @param {{ prefix?: string, fileName?: string }} [options]
 * @returns {Promise<string>} public URL
 * @throws {Error} with `isNetworkError: true` when retrying later may help
 */
export async function uploadPhoto(file, { prefix = 'report', fileName } = {}) {
  const body = await compressForUpload(file);
  const contentType = body.type || 'image/jpeg';
  const key = buildPhotoKey({
    prefix,
    mimeType: contentType,
    fileName: fileName ?? file.name,
    id: randomId(),
  });

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    let status = null;
    let failure = null;

    try {
      const { error } = await withTimeout(
        supabase.storage.from(BUCKET).upload(key, body, { contentType, upsert: false }),
      );
      if (error) {
        status = httpStatus(error);
        failure = error;
      }
    } catch (error) {
      failure = error;
    }

    if (!failure || status === 409) {
      return supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
    }

    // The server understood and refused (size, format, access): don't retry.
    if (status && status >= 400 && status < 500) {
      throw new Error(`Не удалось загрузить фото: ${failure.message}`);
    }

    if (attempt < MAX_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_DELAY_MS * attempt));
    }
  }

  throw networkError();
}
