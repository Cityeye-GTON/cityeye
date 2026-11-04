const SITE_PAYLOAD = /^site_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Link printed in a site's QR code. Opens the bot with that site selected. */
export function buildSiteDeepLink(botUsername, siteId) {
  return `https://t.me/${botUsername}?start=site_${siteId}`;
}

/** Site id from a /start payload, or null if it isn't a valid one. */
export function parseSitePayload(payload) {
  return SITE_PAYLOAD.exec(String(payload ?? '').trim())?.[1]?.toLowerCase() ?? null;
}
