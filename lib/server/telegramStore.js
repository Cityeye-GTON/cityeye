import { randomUUID } from 'crypto';
import { buildPhotoKey } from '../client/photoKey.js';
import { BOT_TICKET_TERRITORY } from '../site.js';
import { speechToText } from '../../backend/src/alemServices.js';
import { createServiceSupabaseClient } from './supabaseServer.js';
import { issueTicket } from './publicTickets.js';
import { readPublicPlaces } from './publicReports.js';
import { isInsideTerritory } from './territoryBounds.js';
import { submitVoiceAppeal } from './voiceActions.js';

const BUCKET = 'reports-images';
// Telegram serves photos as a generic type, and the bucket only accepts images.
const FALLBACK_IMAGE_TYPE = 'image/jpeg';

function assertOk({ error }, action) {
  if (error) throw new Error(`${action}: ${error.message}`);
}

// Refusals a person should read (wrong role, task already closed); anything else is a fault.
const PERSON_ERRORS = new Set(['P0001', 'P0002', '42501']);

function rpcResult({ data, error }, action) {
  if (!error) return { data };
  if (PERSON_ERRORS.has(error.code)) return { error: error.message };
  throw new Error(`${action}: ${error.message}`);
}

const ROLE_ORDER = ['akimat', 'inspector', 'carrier'];

/** Data access for the bot. Uses the service role: these tables aren't public. */
/** The database client can be passed in by a test; by default it is the service client. */
/** `submit` sends an appeal into the system; a test passes a fake. */
export function createTelegramStore(
  supabase = createServiceSupabaseClient(),
  { submit = submitVoiceAppeal } = {},
) {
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
          'site_id,status,lang,last_report_at,voice_slug,voice_step,voice_topic_id,voice_photo_url,voice_lat,voice_lng,voice_address,voice_body,voice_topic_confidence,voice_summary,voice_message_id,resident_territory,carrier_step,carrier_task_id,extension_hours',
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
        .select('id,name,name_kk,photo_required,directions!inner(slug,module)')
        .eq('directions.slug', slug)
        .eq('directions.module', 'district_voice')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      assertOk({ error }, 'read topics');
      return data;
    },

    async listVoiceDirections() {
      const { data, error } = await supabase
        .from('directions')
        .select('slug,name,name_kk,region,region_kk')
        .eq('module', 'district_voice')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      assertOk({ error }, 'read voice directions');
      return data ?? [];
    },

    async isVoiceTopic(slug, topicId) {
      const topics = await this.getVoiceTopics(slug);
      return Boolean(topics?.some((topic) => topic.id === topicId));
    },

    transcribe(bytes) {
      return speechToText(Buffer.from(bytes), 'voice.ogg');
    },

    async submitAppeal(session, body) {
      // A topic read from the resident's words carries its confidence; one
      // chosen with a button has none.
      const confidence = session.voice_topic_confidence ?? null;
      const { data, error } = await submit({
        slug: session.voice_slug,
        appeal: {
          topic_id: session.voice_topic_id,
          lat: session.voice_lat,
          lng: session.voice_lng,
          address: session.voice_address,
          body,
          topic_source: confidence ? 'model' : 'resident',
          topic_confidence: confidence,
        },
        source: 'telegram',
        actor: { role: 'resident', viaDemo: false },
      });
      assertOk({ error }, 'submit appeal');
      if (data?.appeal_id) {
        assertOk(
          await supabase
            .from('voice_appeal_owners')
            .upsert({ appeal_id: data.appeal_id, chat_id: session.chat_id }),
          'remember appeal owner',
        );
      }
      if (data?.problem_id) {
        const { data: problem } = await supabase
          .from('voice_problems')
          .select('appeal_count')
          .eq('id', data.problem_id)
          .maybeSingle();
        data.problem_appeals = problem?.appeal_count ?? null;
      }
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

    /**
     * Take one message for reading: 'claimed', 'same' (Telegram sent it again),
     * 'busy' (another one is being read) or 'step' (not a free-text step).
     */
    async claimFreeText(chatId, messageId) {
      const { data, error } = await supabase.rpc('telegram_claim_freetext', {
        p_chat_id: chatId,
        p_message_id: messageId,
      });
      assertOk({ error }, 'claim free text');
      return data;
    },

    /**
     * Finish a reading: the fields are saved only if the draft still waits for
     * this message. False when it was cancelled or taken by a newer reading.
     */
    async finishFreeText(chatId, messageId, fields) {
      const { data, error } = await supabase
        .from('telegram_sessions')
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq('chat_id', chatId)
        .eq('voice_step', 'freetext_wait')
        .eq('voice_message_id', messageId)
        .select('chat_id');
      assertOk({ error }, 'finish free text');
      return (data ?? []).length > 0;
    },

    /** Does the address name a district of the direction (as voice_find_district reads it)? */
    async addressHasDistrict(slug, address) {
      const text = String(address ?? '').toLowerCase();
      if (!text.trim()) return false;
      const { data, error } = await supabase
        .from('voice_districts')
        .select('aliases,directions!inner(slug)')
        .eq('directions.slug', slug);
      assertOk({ error }, 'read districts');
      return (data ?? []).some((district) =>
        (district.aliases ?? []).some((alias) => alias && text.includes(alias)),
      );
    },

    async addVoiceWatcher(chatId, appealId) {
      assertOk(
        await supabase
          .from('voice_appeal_watchers')
          .upsert({ chat_id: chatId, appeal_id: appealId }),
        'add voice watcher',
      );
    },

    async listMyAppeals(chatId) {
      const { data, error } = await supabase
        .from('voice_appeal_owners')
        .select(
          'created_at,voice_appeals!inner(created_at,voice_topics(name,name_kk),voice_problems(status,in_progress_at,resolution_note))',
        )
        .eq('chat_id', chatId)
        .order('created_at', { ascending: false })
        .limit(5);
      assertOk({ error }, 'list my appeals');
      return (data ?? []).map(({ voice_appeals: appeal }) => ({
        created_at: appeal.created_at,
        topic: appeal.voice_topics,
        problem: appeal.voice_problems,
      }));
    },

    async hasConsent(chatId, version) {
      const { data, error } = await supabase
        .from('telegram_consents')
        .select('chat_id')
        .eq('chat_id', chatId)
        .eq('version', version)
        .maybeSingle();
      assertOk({ error }, 'read consent');
      return Boolean(data);
    },

    /** Repeating it is harmless: one row per chat and version. */
    async saveConsent(chatId, version) {
      assertOk(
        await supabase
          .from('telegram_consents')
          .upsert(
            { chat_id: chatId, version },
            { onConflict: 'chat_id,version', ignoreDuplicates: true },
          ),
        'save consent',
      );
    },

    async topicNeedsPhoto(slug, topicId) {
      const topics = await this.getVoiceTopics(slug);
      return Boolean(topics?.find((topic) => topic.id === topicId)?.photo_required);
    },

    /** Appeals this chat sent since the moment, for the daily limit. */
    async countAppealsSince(chatId, sinceIso) {
      const { count, error } = await supabase
        .from('voice_appeal_owners')
        .select('appeal_id', { count: 'exact', head: true })
        .eq('chat_id', chatId)
        .gte('created_at', sinceIso);
      assertOk({ error }, 'count appeals');
      return count ?? 0;
    },

    /** The same field the site fills for staff (app/api/public/reports/route.js). */
    async setAppealPhoto(appealId, photoUrl) {
      assertOk(
        await supabase.from('voice_appeals').update({ photo_url: photoUrl }).eq('id', appealId),
        'save appeal photo',
      );
    },

    /** {code, secret}, or null: the appeal stands without a number. */
    issueAppealTicket(appealId) {
      return issueTicket(BOT_TICKET_TERRITORY, 'voice_appeal', appealId);
    },

    /** {data: {code, score}}, {notFound: true}, or {refused: <reason for the person>}. */
    async rateTicket(code, chatId, score) {
      const { data, error } = await supabase.rpc('ticket_rate_by_chat', {
        p_code: code,
        p_chat_id: chatId,
        p_score: score,
      });
      if (!error) return { data };
      if (error.code === 'P0002') return { notFound: true };
      if (error.code === 'P0001') return { refused: error.message };
      if (error.code === '22023') return { refused: 'Оценка от 1 до 5' };
      throw new Error(`rate ticket: ${error.message}`);
    },

    /**
     * The chat's latest appeals, newest first, at most 10. A numbered one:
     * {code, topic, stage, due_at}; the stage comes from ticket_status, as on
     * /api/public/tickets (no batch form, so one call per row), and a row whose
     * status cannot be read keeps stage and due date null. One without a number
     * (sent before numbers, or the number failed): {code: null, topic,
     * created_at, problem}.
     */
    async listMyTickets(chatId) {
      const { data: owners, error } = await supabase
        .from('voice_appeal_owners')
        .select(
          'appeal_id,created_at,voice_appeals!inner(created_at,voice_topics(name,name_kk),voice_problems(status,in_progress_at,resolution_note))',
        )
        .eq('chat_id', chatId)
        .order('created_at', { ascending: false })
        .limit(10);
      assertOk({ error }, 'list my tickets');
      if (!owners?.length) return [];
      const { data: tickets, error: ticketsError } = await supabase
        .from('public_tickets')
        .select('code,secret,ref_id')
        .eq('kind', 'voice_appeal')
        .in(
          'ref_id',
          owners.map((row) => row.appeal_id),
        );
      assertOk({ error: ticketsError }, 'read tickets');
      const byAppeal = new Map((tickets ?? []).map((ticket) => [ticket.ref_id, ticket]));
      return Promise.all(
        owners.map(async (row) => {
          const appeal = row.voice_appeals ?? {};
          const ticket = byAppeal.get(row.appeal_id);
          if (!ticket) {
            return {
              code: null,
              topic: appeal.voice_topics ?? null,
              created_at: appeal.created_at ?? row.created_at,
              problem: appeal.voice_problems ?? null,
            };
          }
          let status = null;
          try {
            const { data, error: statusError } = await supabase.rpc('ticket_status', {
              p_code: ticket.code,
              p_secret: ticket.secret,
            });
            assertOk({ error: statusError }, 'read ticket status');
            status = data;
          } catch (statusError) {
            console.error('[telegram] ticket status failed:', ticket.code, statusError.message);
          }
          return {
            code: ticket.code,
            topic: appeal.voice_topics ?? null,
            stage: status?.stage ?? null,
            due_at: status?.due_at ?? null,
          };
        }),
      );
    },

    /** Is the point inside the pilot (a fixed oblast box, else the box of its places)? */
    async isInsideTerritory(slug, lat, lng) {
      const territories = await readPublicPlaces();
      const territory = territories.find((item) => item.slug === slug);
      return isInsideTerritory(slug, lat, lng, territory?.places ?? []);
    },

    async rateProblem(problemId, chatId, solved) {
      const { data, error } = await supabase.rpc('voice_rate_problem', {
        p_problem_id: problemId,
        p_chat_id: chatId,
        p_solved: solved,
      });
      assertOk({ error }, 'rate problem');
      return data;
    },

    /** Is the chat a staff member's or a carrier's (linked account or invite)? */
    async isStaffChat(chatId) {
      const tables = ['telegram_user_chats', 'telegram_carrier_chats', 'telegram_escalation_chats'];
      const counts = await Promise.all(
        tables.map(async (table) => {
          const { count, error } = await supabase
            .from(table)
            .select('chat_id', { count: 'exact', head: true })
            .eq('chat_id', chatId);
          assertOk({ error }, `read ${table}`);
          return count ?? 0;
        }),
      );
      return counts.some((count) => count > 0);
    },

    /** The account a chat is linked to, if any. */
    async chatUser(chatId) {
      const { data, error } = await supabase
        .from('telegram_user_chats')
        .select('user_id')
        .eq('chat_id', chatId)
        .limit(1)
        .maybeSingle();
      assertOk({ error }, 'read chat user');
      return data?.user_id ?? null;
    },

    /** A task with its site, and the role this account has in the task's direction. */
    async taskForUser(taskId, userId) {
      const { data: task, error } = await supabase
        .from('waste_tasks')
        .select(
          'id,status,assignee_id,due_at,accepted_at,waste_sites!inner(code,address,lat,lng,direction_id,directions(settings))',
        )
        .eq('id', taskId)
        .maybeSingle();
      assertOk({ error }, 'read task');
      if (!task) return null;
      const site = task.waste_sites;
      const { data: members, error: memberError } = await supabase
        .from('direction_members')
        .select('role')
        .eq('direction_id', site.direction_id)
        .eq('user_id', userId);
      assertOk({ error: memberError }, 'read role');
      const roles = (members ?? []).map((row) => row.role);
      return {
        task,
        site,
        zone: site.directions?.settings?.time_zone ?? 'Asia/Almaty',
        role: ROLE_ORDER.find((role) => roles.includes(role)) ?? null,
      };
    },

    /** Open tasks a carrier can work on: their own and the unassigned ones. */
    async listCarrierTasks(userId) {
      const { data: memberships, error } = await supabase
        .from('direction_members')
        .select('direction_id,directions(settings)')
        .eq('user_id', userId)
        .eq('role', 'carrier');
      assertOk({ error }, 'read carrier directions');
      const directionIds = (memberships ?? []).map((row) => row.direction_id);
      if (directionIds.length === 0) return { tasks: [], zone: 'Asia/Almaty' };
      const { data, error: tasksError } = await supabase
        .from('waste_tasks')
        .select(
          'id,due_at,assignee_id,accepted_at,waste_sites!inner(code,address,lat,lng,direction_id)',
        )
        .eq('status', 'open')
        .in('waste_sites.direction_id', directionIds)
        .or(`assignee_id.eq.${userId},assignee_id.is.null`)
        .order('due_at', { ascending: true })
        .limit(10);
      assertOk({ error: tasksError }, 'read carrier tasks');
      return {
        tasks: data ?? [],
        zone: memberships[0].directions?.settings?.time_zone ?? 'Asia/Almaty',
      };
    },

    async takeTask(taskId, userId) {
      return rpcResult(
        await supabase.rpc('waste_take_task', { p_task_id: taskId, p_user_id: userId }),
        'take task',
      );
    },

    async closeTask(taskId, role, photoUrl) {
      return rpcResult(
        await supabase.rpc('waste_close_task', {
          p_task_id: taskId,
          p_after_photo_url: photoUrl,
          p_photo_check: 'unavailable',
          p_photo_check_note: null,
          p_actor_role: role,
          p_via_demo: false,
        }),
        'close task',
      );
    },

    async requestExtension(taskId, userId, hours, reason) {
      return rpcResult(
        await supabase.rpc('waste_request_extension', {
          p_task_id: taskId,
          p_user_id: userId,
          p_hours: hours,
          p_reason: reason,
        }),
        'request extension',
      );
    },

    async decideExtension(requestId, approve, userId) {
      return rpcResult(
        await supabase.rpc('waste_decide_extension', {
          p_request_id: requestId,
          p_approve: approve,
          p_user_id: userId,
        }),
        'decide extension',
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

    /** {subscribed, code, stage, updated_at, can_confirm}, {subscribed: false, reason}, or null if not found. */
    async subscribeTicket(code, secretPrefix, chatId) {
      const { data, error } = await supabase.rpc('ticket_subscribe', {
        p_code: code,
        p_secret_prefix: secretPrefix,
        p_chat_id: chatId,
      });
      assertOk({ error }, 'subscribe ticket');
      return data ?? null;
    },

    /** {data: {stage}}, {notFound: true}, or {refused: <reason for the person>}. */
    async confirmTicketByChat(code, chatId, solved) {
      const { data, error } = await supabase.rpc('ticket_confirm_by_chat', {
        p_code: code,
        p_chat_id: chatId,
        p_solved: solved,
      });
      if (!error) return { data };
      if (error.code === 'P0002') return { notFound: true };
      if (error.code === 'P0001') return { refused: error.message };
      throw new Error(`confirm ticket: ${error.message}`);
    },

    async addWatcher(chatId, siteId) {
      assertOk(
        await supabase.from('telegram_watchers').upsert({ chat_id: chatId, site_id: siteId }),
        'add watcher',
      );
    },
  };
}
