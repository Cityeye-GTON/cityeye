/** Tickets a resident has submitted, kept on this device only. */
const KEY = 'cityeye_tickets';
const MAX = 20;
const CODE = /^[А-ЯЁ]{2}-\d{4,}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function valid(t) {
  return Boolean(t) && CODE.test(String(t.code)) && UUID.test(String(t.secret));
}

/** Returns true if the list was written. */
function save(list, storage) {
  if (!storage) return false;
  try {
    storage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
    return true;
  } catch {
    // storage full or blocked: the ticket page link still works
    return false;
  }
}

/** Stored tickets, oldest first. */
export function readTickets(storage = defaultStorage()) {
  try {
    const parsed = JSON.parse(storage?.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(valid)
      .map((t) => ({ code: String(t.code), secret: String(t.secret) }))
      .slice(-MAX);
  } catch {
    return [];
  }
}

/**
 * Keep a ticket (max 20, newest last). Returns true if it is in storage now,
 * false if it is malformed or the storage write failed (full, blocked, none).
 */
export function rememberTicket(ticket, storage = defaultStorage()) {
  if (!valid(ticket)) return false;
  const list = readTickets(storage);
  if (list.some((t) => t.code === ticket.code)) return true;
  list.push({ code: ticket.code, secret: ticket.secret });
  return save(list, storage);
}

/** Link that moves all stored tickets to another device. */
export function ticketsLink(origin, storage = defaultStorage()) {
  const parts = readTickets(storage).map((t) => `${encodeURIComponent(t.code)}.${t.secret}`);
  return `${origin}/my#t=${parts.join(',')}`;
}

/** Merge tickets from a `#t=...` hash into storage. Returns how many valid ones it held. */
export function importTicketsFromHash(
  hash = globalThis.location?.hash ?? '',
  storage = defaultStorage(),
) {
  const match = /^#?t=(.*)$/.exec(String(hash));
  if (!match) return 0;
  let count = 0;
  for (const entry of match[1].split(',')) {
    const dot = entry.lastIndexOf('.');
    if (dot < 0) continue;
    let code;
    try {
      code = decodeURIComponent(entry.slice(0, dot));
    } catch {
      continue;
    }
    if (rememberTicket({ code, secret: entry.slice(dot + 1) }, storage)) count += 1;
  }
  return count;
}
