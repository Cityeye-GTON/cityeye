const SITE_PAYLOAD = /^site_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Link printed in a site's QR code. Opens the bot with that site selected. */
export function buildSiteDeepLink(botUsername, siteId) {
  return `https://t.me/${botUsername}?start=site_${siteId}`;
}

/** Link residents use to send an appeal in a "Голос района" direction. */
export function buildVoiceDeepLink(botUsername, slug) {
  return `https://t.me/${botUsername}?start=voice_${slug}`;
}

// The residents' site territory → the payload the bot reads (parseTerritoryPayload).
const RESIDENT_PAYLOADS = { 'voice-abai': 'abai', 'waste-konaev': 'konaev' };

/**
 * «Написать в Telegram» on the residents' site: opens the bot on the chosen
 * territory. An unknown territory opens the bot, which then asks for one.
 * Null without a bot name (the link is hidden).
 */
export function residentBotLink(territorySlug, botUsername) {
  if (!botUsername) return null;
  const payload = Object.hasOwn(RESIDENT_PAYLOADS, territorySlug ?? '')
    ? RESIDENT_PAYLOADS[territorySlug]
    : null;
  return payload ? `https://t.me/${botUsername}?start=${payload}` : `https://t.me/${botUsername}`;
}

/** One-time invite token from a /start payload, or null. */
export function parseInvitePayload(payload) {
  return /^invite_([0-9a-f]{40})$/.exec(String(payload ?? '').trim())?.[1] ?? null;
}

/** One-time token connecting a chat to an account, from a /start payload, or null. */
export function parseAccountPayload(payload) {
  return /^link_([0-9a-f]{40})$/.exec(String(payload ?? '').trim())?.[1] ?? null;
}

/** Direction slug from a /start payload, or null. */
export function parseVoicePayload(payload) {
  return /^voice_([a-z0-9-]+)$/.exec(String(payload ?? '').trim())?.[1] ?? null;
}

/** Territory from a resident link (?start=abai / ?start=konaev), or null. */
export function parseTerritoryPayload(payload) {
  return /^(abai|konaev)$/.exec(String(payload ?? '').trim())?.[1] ?? null;
}

/** Site id from a /start payload, or null if it isn't a valid one. */
export function parseSitePayload(payload) {
  return SITE_PAYLOAD.exec(String(payload ?? '').trim())?.[1]?.toLowerCase() ?? null;
}

const LATIN_PREFIX = { АБ: 'AB', КН: 'KN' };
const TICKET_PAYLOAD = /^t_([A-Za-z]{2}\d{1,8})_([0-9a-fA-F]{8})$/;

/**
 * Ticket from a /start payload built by ticketDeepLink: the Latin code and the
 * first 8 characters of its secret. Null if malformed. The database checks both.
 */
export function parseTicketPayload(payload) {
  const match = TICKET_PAYLOAD.exec(String(payload ?? '').trim());
  return match ? { code: match[1].toUpperCase(), secretPrefix: match[2].toLowerCase() } : null;
}

/** Link that opens the bot and subscribes the chat to one ticket, or null without a bot. */
export function ticketDeepLink({ code, secret }, botUsername) {
  if (!botUsername) return null;
  const latin = String(code)
    .replace(/^[А-ЯЁ]{2}/u, (prefix) => LATIN_PREFIX[prefix] ?? prefix)
    .replace('-', '');
  return `https://t.me/${botUsername}?start=t_${latin}_${String(secret).slice(0, 8)}`;
}
