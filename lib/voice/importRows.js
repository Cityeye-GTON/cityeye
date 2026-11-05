import { translate } from '../i18n/messages.js';

/**
 * Turn CSV rows into appeals. Personal columns (name, phone) are ignored even
 * if the file has them: only the columns below are ever read.
 */
const COLUMN_ALIASES = {
  topic: ['тема', 'topic'],
  address: ['адрес', 'address'],
  lat: ['широта', 'lat', 'latitude'],
  lng: ['долгота', 'lng', 'lon', 'long', 'longitude'],
  body: ['текст', 'описание', 'text', 'body'],
  date: ['дата', 'date'],
};

const MAX_TEXT_LENGTH = 2000;

function normalize(value) {
  return String(value ?? '')
    .replace(/^﻿/, '')
    .trim()
    .toLowerCase();
}

function toNumber(value) {
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  return text === '' ? null : Number(text);
}

/** Accepts 2026-11-05 and 05.11.2026. */
function toIsoDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text);
  const iso = ru ? `${ru[3]}-${ru[2]}-${ru[1]}` : text;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

/**
 * @param {Array<Array<unknown>>} table rows including the header
 * @param {Array<{id: string, name: string}>} topics
 * @returns {{ appeals: object[], errors: string[] }}
 */
export function rowsToAppeals(table, topics, lang = 'ru') {
  const headers = (table?.[0] ?? []).map(normalize);
  const columnOf = {};
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    columnOf[field] = headers.findIndex((header) => aliases.includes(header));
  }
  if (columnOf.topic < 0) {
    return { appeals: [], errors: [translate(lang, 'import.appealsColumns')] };
  }

  // A file can name a topic in either language.
  const topicByName = new Map(
    topics.flatMap((topic) => [
      [normalize(topic.name), topic.id],
      ...(topic.name_kk ? [[normalize(topic.name_kk), topic.id]] : []),
    ]),
  );
  const cell = (row, field) => (columnOf[field] >= 0 ? row[columnOf[field]] : null);
  const appeals = [];
  const errors = [];

  table.slice(1).forEach((row, index) => {
    const line = index + 2;
    if (row.every((value) => String(value ?? '').trim() === '')) return;

    const topicId = topicByName.get(normalize(cell(row, 'topic')));
    if (!topicId) {
      errors.push(translate(lang, 'import.unknownTopic', { line }));
      return;
    }

    const lat = toNumber(cell(row, 'lat'));
    const lng = toNumber(cell(row, 'lng'));
    const hasPoint = lat !== null && lng !== null;
    const validPoint = hasPoint && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const address = String(cell(row, 'address') ?? '').trim();

    if ((lat !== null || lng !== null) && !validPoint) {
      errors.push(translate(lang, 'import.badCoordinates', { line }));
      return;
    }
    if (!validPoint && !address) {
      errors.push(translate(lang, 'import.needPlace', { line }));
      return;
    }

    const createdAt = toIsoDate(cell(row, 'date'));
    if (createdAt === undefined) {
      errors.push(translate(lang, 'import.badDate', { line }));
      return;
    }

    appeals.push({
      topic_id: topicId,
      lat: validPoint ? lat : null,
      lng: validPoint ? lng : null,
      address: address || null,
      body:
        String(cell(row, 'body') ?? '')
          .trim()
          .slice(0, MAX_TEXT_LENGTH) || null,
      created_at: createdAt,
    });
  });

  return { appeals, errors };
}
