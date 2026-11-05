const SITE_PAYLOAD = /^site_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Link printed in a site's QR code. Opens the bot with that site selected. */
export function buildSiteDeepLink(botUsername, siteId) {
  return `https://t.me/${botUsername}?start=site_${siteId}`;
}

/** Link residents use to send an appeal in a "Голос района" direction. */
export function buildVoiceDeepLink(botUsername, slug) {
  return `https://t.me/${botUsername}?start=voice_${slug}`;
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

/** Site id from a /start payload, or null if it isn't a valid one. */
export function parseSitePayload(payload) {
  return SITE_PAYLOAD.exec(String(payload ?? '').trim())?.[1]?.toLowerCase() ?? null;
}
