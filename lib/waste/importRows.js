import { translate } from '../i18n/messages.js';

/**
 * Turn rows from a CSV or Excel file into sites to import. The first row holds
 * the column names. Bad rows are reported by line and skipped, so one typo
 * doesn't block a list of fifty sites.
 */

const COLUMN_ALIASES = {
  address: ['адрес', 'address'],
  lat: ['широта', 'lat', 'latitude'],
  lng: ['долгота', 'lng', 'lon', 'long', 'longitude'],
  container_count: [
    'контейнеры',
    'контейнеров',
    'число контейнеров',
    'containers',
    'container_count',
  ],
};

const MAX_ADDRESS_LENGTH = 300;

function normalizeHeader(value) {
  return String(value ?? '')
    .replace(/^﻿/, '')
    .trim()
    .toLowerCase();
}

function toNumber(value) {
  if (typeof value === 'number') return value;
  const text = String(value ?? '')
    .trim()
    .replace(',', '.');
  return text === '' ? NaN : Number(text);
}

/** Parse CSV text. Handles quotes and both , and ; (Excel's export in ru locales). */
export function parseCsv(text) {
  const source = String(text ?? '').replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const delimiter =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

/**
 * @param {Array<Array<unknown>>} table rows including the header
 * @returns {{ sites: object[], errors: string[] }}
 */
export function rowsToSites(table, lang = 'ru') {
  const headers = (table?.[0] ?? []).map(normalizeHeader);
  const columnOf = {};
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    columnOf[field] = headers.findIndex((header) => aliases.includes(header));
  }

  const missing = ['address', 'lat', 'lng'].filter((field) => columnOf[field] < 0);
  if (missing.length > 0) {
    return {
      sites: [],
      errors: [translate(lang, 'import.sitesColumns')],
    };
  }

  const sites = [];
  const errors = [];
  const seenAddresses = new Set();

  table.slice(1).forEach((row, index) => {
    const line = index + 2;
    if (row.every((cell) => String(cell ?? '').trim() === '')) return;

    const address = String(row[columnOf.address] ?? '').trim();
    const lat = toNumber(row[columnOf.lat]);
    const lng = toNumber(row[columnOf.lng]);

    if (!address || address.length > MAX_ADDRESS_LENGTH) {
      errors.push(translate(lang, 'import.noAddress', { line }));
      return;
    }
    if (
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      !Number.isFinite(lng) ||
      Math.abs(lng) > 180
    ) {
      errors.push(translate(lang, 'import.badCoordinates', { line }));
      return;
    }

    const key = address.toLowerCase();
    if (seenAddresses.has(key)) {
      errors.push(translate(lang, 'import.repeatedAddress', { line }));
      return;
    }
    seenAddresses.add(key);

    const site = { address, lat, lng };
    if (columnOf.container_count >= 0) {
      const raw = row[columnOf.container_count];
      if (String(raw ?? '').trim() !== '') {
        const count = toNumber(raw);
        if (!Number.isInteger(count) || count < 0) {
          errors.push(translate(lang, 'import.badContainers', { line }));
          return;
        }
        site.container_count = count;
      }
    }
    sites.push(site);
  });

  return { sites, errors };
}
