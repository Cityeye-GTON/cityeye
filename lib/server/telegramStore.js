import { randomUUID } from 'crypto';
import { buildPhotoKey } from '../client/photoKey.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

const BUCKET = 'reports-images';
// Telegram serves photos as a generic type, and the bucket only accepts images.
const FALLBACK_IMAGE_TYPE = 'image/jpeg';

function assertOk({ error }, action) {
  if (error) throw new Error(`${action}: ${error.message}`);
}

/** Data access for the bot. Uses the service role: these tables aren't public. */
export function createTelegramStore() {
  const supabase = createServiceSupabaseClient();

  return {
    async getSite(siteId) {
      const { data, error } = await supabase
        .from('waste_sites')
        .select('id,address')
        .eq('id', siteId)
        .eq('is_active', true)
        .maybeSingle();
      assertOk({ error }, 'read site');
      return data;
    },

    async getSession(chatId) {
      const { data, error } = await supabase
        .from('telegram_sessions')
        .select('site_id,status,last_report_at')
        .eq('chat_id', chatId)
        .maybeSingle();
      assertOk({ error }, 'read session');
      return data;
    },

    async saveSession(chatId, fields) {
      assertOk(
        await supabase
          .from('telegram_sessions')
          .upsert({ chat_id: chatId, ...fields, updated_at: new Date().toISOString() }),
        'save session',
      );
    },

    async uploadPhoto(bytes, contentType) {
      const type = contentType?.startsWith('image/') ? contentType : FALLBACK_IMAGE_TYPE;
      const key = buildPhotoKey({ prefix: 'tg', mimeType: type, id: randomUUID() });
      assertOk(
        await supabase.storage.from(BUCKET).upload(key, bytes, { contentType: type }),
        'upload photo',
      );
      return supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
    },

    async submitStatus(siteId, status, photoUrl) {
      const { data, error } = await supabase.rpc('waste_submit_status', {
        p_site_id: siteId,
        p_status: status,
        p_photo_url: photoUrl,
      });
      assertOk({ error }, 'submit status');
      return data;
    },

    async addWatcher(chatId, siteId) {
      assertOk(
        await supabase.from('telegram_watchers').upsert({ chat_id: chatId, site_id: siteId }),
        'add watcher',
      );
    },
  };
}
