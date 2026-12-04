import { scrubPersonalData } from '../voice/privacy.js';
import { resolveDirectionActor } from './directionActor.js';
import { createServiceSupabaseClient } from './supabaseServer.js';

export const VOICE_STAFF_ROLES = ['operator', 'service', 'akimat'];
// Who may read appeals with text and address: staff and the leadership.
export const VOICE_READ_ROLES = [...VOICE_STAFF_ROLES, 'leader'];

const MAX_TEXT_LENGTH = 2000;
const MAX_ADDRESS_LENGTH = 300;

export function resolveVoiceActor(request, where) {
  return resolveDirectionActor(request, where);
}

function cleanText(value, maxLength) {
  return typeof value === 'string' ? scrubPersonalData(value.slice(0, maxLength)) || null : null;
}

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

/** The single way an appeal enters the system, whatever channel it came from. */
export function submitVoiceAppeal({ slug, appeal, source, actor }) {
  return createServiceSupabaseClient().rpc('voice_submit_appeal', {
    p_direction_slug: slug,
    p_topic_id: appeal.topic_id ?? null,
    p_lat: finiteOrNull(appeal.lat),
    p_lng: finiteOrNull(appeal.lng),
    p_address: cleanText(appeal.address, MAX_ADDRESS_LENGTH),
    p_body: cleanText(appeal.body, MAX_TEXT_LENGTH),
    p_source: source,
    p_actor_role: actor.role,
    p_via_demo: actor.viaDemo,
    p_created_at: appeal.created_at ?? null,
    p_topic_source: appeal.topic_source ?? 'resident',
    p_topic_confidence: appeal.topic_confidence ?? null,
  });
}
