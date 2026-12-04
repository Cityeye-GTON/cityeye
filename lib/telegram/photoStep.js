/**
 * The photo of an appeal: required for some topics, otherwise «Без фото».
 * Only an image up to 10 MB is kept; anything else asks for the photo again.
 * An image sent as a file loses its metadata (EXIF: GPS, device) first.
 */
import { NEEDS_PHOTO_TYPES, stripImageMetadata } from './stripMetadata.js';

export const PHOTO_SKIP = 'vp:skip';
/** «Дальше» with a photo already attached (after «Назад» from the place step). */
export const PHOTO_NEXT = 'vp:next';
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** Photos the site can store and show; no svg (active content), gif or tiff. */
export const PHOTO_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const RU = {
  askRequired: 'Пришлите фото проблемы: для этой темы оно обязательно.',
  askOptional: 'Пришлите фото проблемы, если есть. Или нажмите «Без фото».',
  skip: 'Без фото',
  again: 'Не получилось принять фото. Пришлите фото ещё раз — изображение до 10 МБ.',
  required: 'Для этой темы нужно фото. Пришлите его, чтобы продолжить.',
  asPhoto:
    'Этот файл (HEIC) бот принять не может. Пришлите снимок как фото, а не как файл: скрепка → Галерея.',
  attached: 'Фото прикреплено. Пришлите другое, чтобы заменить его, или нажмите «Дальше».',
  next: 'Дальше ➡️',
};

// A draft for a native speaker to review.
const KK = {
  askRequired: 'Мәселенің фотосын жіберіңіз: бұл тақырып үшін ол міндетті.',
  askOptional: 'Мәселенің фотосы болса, жіберіңіз. Немесе «Фотосыз» батырмасын басыңыз.',
  skip: 'Фотосыз',
  again: 'Фотоны қабылдау мүмкін болмады. Фотоны қайта жіберіңіз — 10 МБ-қа дейінгі сурет.',
  required: 'Бұл тақырып үшін фото қажет. Жалғастыру үшін оны жіберіңіз.',
  asPhoto:
    'Бот бұл файлды (HEIC) қабылдай алмайды. Суретті файл ретінде емес, фото ретінде жіберіңіз: қыстырғыш → Галерея.',
  attached:
    'Фото тіркелді. Ауыстыру үшін басқасын жіберіңіз немесе «Әрі қарай» батырмасын басыңыз.',
  next: 'Әрі қарай ➡️',
};

export const PHOTO_TEXTS = { ru: RU, kk: KK };

export const photoText = (lang) => (lang === 'kk' ? KK : RU);

const area = (size) => (size.width ?? 0) * (size.height ?? 0);

/**
 * The photo in a message: the largest size of a photo, or an image sent as a
 * file. Null when the message holds no image at all (a pdf, a text).
 * @returns {{ fileId: string, contentType: string, size: number | null } | null}
 */
export function pickPhoto(message) {
  if (Array.isArray(message?.photo) && message.photo.length > 0) {
    const largest = message.photo.reduce((best, size) => (area(size) >= area(best) ? size : best));
    return {
      fileId: largest.file_id,
      contentType: 'image/jpeg',
      size: largest.file_size ?? null,
      asFile: false,
    };
  }
  const document = message?.document;
  if (PHOTO_TYPES.has(document?.mime_type) && !NEEDS_PHOTO_TYPES.has(document.mime_type)) {
    return {
      fileId: document.file_id,
      contentType: document.mime_type,
      size: document.file_size ?? null,
      asFile: true,
    };
  }
  return null;
}

/** A HEIC/HEIF file: its metadata cannot be stripped here, so it is asked as a photo. */
export function isHeicFile(message) {
  return NEEDS_PHOTO_TYPES.has(message?.document?.mime_type);
}

/** Does the message try to send a photo or a file (even a wrong one)? */
export function hasAttachment(message) {
  return Boolean(message?.photo || message?.document);
}

/**
 * Download the photo from Telegram and put it where the site keeps photos.
 * An appeal photo is private. Returns its reference, or null when it is not an image, too large or failed.
 */
export async function savePhoto(message, { tg, store }) {
  const photo = pickPhoto(message);
  if (!photo || (photo.size != null && photo.size > MAX_PHOTO_BYTES)) return null;
  try {
    const { bytes } = await tg.downloadFile(photo.fileId);
    if (!bytes || bytes.byteLength > MAX_PHOTO_BYTES) return null;
    // Telegram's compressed photo has no metadata; a file keeps it, so it is stripped.
    const clean = photo.asFile ? stripImageMetadata(bytes, photo.contentType) : bytes;
    if (!clean) return null;
    return await store.uploadPhoto(clean, photo.contentType, { isPrivate: true });
  } catch (error) {
    console.warn('[telegram] photo failed:', error.message);
    return null;
  }
}

/**
 * The photo question: «Без фото» only when the topic does not need one. With a
 * photo already attached it says so and offers «Дальше».
 */
export async function askPhoto(chatId, { required, attached, controls, text }, { tg, lang }) {
  const TEXT = photoText(lang);
  const question = attached ? TEXT.attached : required ? TEXT.askRequired : TEXT.askOptional;
  await tg.sendMessage(chatId, text ?? question, {
    reply_markup: {
      inline_keyboard: [
        ...(attached ? [[{ text: TEXT.next, callback_data: PHOTO_NEXT }]] : []),
        ...(required ? [] : [[{ text: TEXT.skip, callback_data: PHOTO_SKIP }]]),
        controls,
      ],
    },
  });
}
