import { randomUUID } from 'crypto';
import { buildPhotoKey } from '../client/photoKey.js';
import { speechToText } from '../../backend/src/alemServices.js';
import { createServiceSupabaseClient } from './supabaseServer.js';
import { submitVoiceAppeal } from './voiceActions.js';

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
        .select(
          'site_id,status,lang,last_report_at,voice_slug,voice_step,voice_topic_id,voice_lat,voice_lng,voice_address',
        )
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

    async getVoiceTopics(slug) {
      const { data, error } = await supabase
        .from('voice_topics')
        .select('id,name,name_kk,directions!inner(slug,module)')
        .eq('directions.slug', slug)
        .eq('directions.module', 'district_voice')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      assertOk({ error }, 'read topics');
      return data;
    },

    async isVoiceTopic(slug, topicId) {
      const topics = await this.getVoiceTopics(slug);
      return Boolean(topics?.some((topic) => topic.id === topicId));
    },

    transcribe(bytes) {
      return speechToText(Buffer.from(bytes), 'voice.ogg');
    },

    async submitAppeal(session, body) {
      const { data, error } = await submitVoiceAppeal({
        slug: session.voice_slug,
        appeal: {
          topic_id: session.voice_topic_id,
          lat: session.voice_lat,
          lng: session.voice_lng,
          address: session.voice_address,
          body,
        },
        source: 'telegram',
        actor: { role: 'resident', viaDemo: false },
      });
      assertOk({ error }, 'submit appeal');
      if (!data?.district) return data;

      // The rule answers with the Russian name; the person may be writing in Kazakh.
      const { data: district } = await supabase
        .from('voice_districts')
        .select('name_kk,directions!inner(slug)')
        .eq('directions.slug', session.voice_slug)
        .eq('name', data.district)
        .maybeSingle();
      return { ...data, district_kk: district?.name_kk ?? null };
    },

    async addVoiceWatcher(chatId, appealId) {
      assertOk(
        await supabase
          .from('voice_appeal_watchers')
          .upsert({ chat_id: chatId, appeal_id: appealId }),
        'add voice watcher',
      );
    },

    async linkAccount(token, chatId) {
      const { data, error } = await supabase.rpc('telegram_link_account', {
        p_token: token,
        p_chat_id: chatId,
      });
      assertOk({ error }, 'link account');
      return data;
    },

    async acceptInvite(token, chatId) {
      const { data, error } = await supabase.rpc('telegram_accept_invite', {
        p_token: token,
        p_chat_id: chatId,
      });
      assertOk({ error }, 'accept invite');
      return data;
    },

    async disconnectChat(chatId) {
      const { data, error } = await supabase.rpc('telegram_disconnect', { p_chat_id: chatId });
      assertOk({ error }, 'disconnect chat');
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
