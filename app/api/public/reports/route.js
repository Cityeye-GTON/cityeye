import { NextResponse } from 'next/server';
import {
  enforceRateLimit,
  enforceSharedRateLimit,
  rateLimitResponse,
} from '../../../../lib/server/rateLimit.js';
import {
  forgetPublicReports,
  readPublicReports,
  topicCategory,
} from '../../../../lib/server/publicReports.js';
import { privatePhotoExists } from '../../../../lib/server/photos.js';
import { createServiceSupabaseClient } from '../../../../lib/server/supabaseServer.js';
import { submitVoiceAppeal } from '../../../../lib/server/voiceActions.js';
import { readWasteWorkspace } from '../../../../lib/server/wasteRepository.js';
import { respondToRule } from '../../../../lib/server/wasteActions.js';
import { issueTicket, ticketJson } from '../../../../lib/server/publicTickets.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9-]{1,64}$/;
const PHOTO_URL =
  /^https:\/\/dvwfjpqbnusjegwtpyau\.supabase\.co\/storage\/v1\/object\/public\/reports-images\/[A-Za-z0-9._-]+$/;
// A resident at a waste site stands next to it; farther than this is another place.
const NEAREST_SITE_M = 300;
const RESIDENT = { role: 'resident', viaDemo: false };

/** The territory's reports for the map and the feed of the residents' site. */
export async function GET(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-reports',
    max: 120,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const territory = request.nextUrl.searchParams.get('territory') ?? '';
  if (!SLUG.test(territory)) {
    return NextResponse.json({ error: 'Неизвестная территория' }, { status: 400 });
  }
  try {
    const page = await readPublicReports(territory);
    if (!page) return NextResponse.json({ error: 'Территория не найдена' }, { status: 404 });
    return NextResponse.json(page);
  } catch (error) {
    console.error('[public] reports failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить обращения' }, { status: 500 });
  }
}

function distanceM(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.sqrt(x * x + y * y) * 6371000;
}

async function topicFor(slug, category) {
  const supabase = createServiceSupabaseClient();
  const { data: direction } = await supabase
    .from('directions')
    .select('id')
    .eq('slug', slug)
    .maybeSingle();
  if (!direction) return null;
  const { data: topics } = await supabase
    .from('voice_topics')
    .select('id,name')
    .eq('direction_id', direction.id);
  const list = topics ?? [];
  return (
    list.find((topic) => topicCategory(topic.name) === category) ??
    list.find((topic) => topicCategory(topic.name) === 'other') ??
    null
  );
}

/**
 * A resident's report from the original CityEye form. No account. It goes
 * where staff work: an appeal in «Голос района», or a status with a photo for
 * the nearest waste site.
 */
export async function POST(request) {
  const limit = await enforceRateLimit(request, {
    bucket: 'public-report',
    max: 5,
    windowSec: 600,
  });
  if (!limit.allowed) return rateLimitResponse(limit);
  const shared = await enforceSharedRateLimit(request, {
    bucket: 'public-report',
    max: 5,
    windowSec: 600,
  });
  if (!shared.allowed) return rateLimitResponse(shared);

  const body = await request.json().catch(() => ({}));
  // A field people never see. Bots fill every field; answer them as if it worked.
  if (body?.website) return NextResponse.json({ ok: true, id: null });

  const territory = typeof body?.territory === 'string' ? body.territory : '';
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  const photoUrl = typeof body?.image_url === 'string' ? body.image_url : '';
  if (!SLUG.test(territory)) {
    return NextResponse.json({ error: 'Выберите территорию' }, { status: 400 });
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: 'Отметьте место на карте' }, { status: 400 });
  }
  // Personal data are processed only with the resident's consent (Law of RK).
  if (body?.consent !== true) {
    return NextResponse.json(
      { error: 'Нужно согласие на обработку персональных данных' },
      { status: 400 },
    );
  }

  const supabase = createServiceSupabaseClient();
  const { data: direction } = await supabase
    .from('directions')
    .select('slug,module')
    .eq('slug', territory)
    .maybeSingle();
  if (!direction) return NextResponse.json({ error: 'Территория не найдена' }, { status: 404 });

  // «Голос района» takes only private photos that were really uploaded.
  const photoOk =
    direction.module === 'district_voice'
      ? await privatePhotoExists(supabase, photoUrl)
      : PHOTO_URL.test(photoUrl);
  if (!photoOk) {
    return NextResponse.json(
      { error: 'Добавьте фото. Если оно уже добавлено, обновите страницу и отправьте ещё раз.' },
      { status: 400 },
    );
  }

  if (direction.module === 'district_voice') {
    const topic = await topicFor(territory, body?.category);
    const result = await submitVoiceAppeal({
      slug: territory,
      appeal: {
        topic_id: topic?.id ?? null,
        lat,
        lng,
        address: body?.address,
        body: body?.comment,
      },
      source: 'web',
      actor: RESIDENT,
    });
    if (!result.error && result.data?.appeal_id) {
      // The photo is kept with the appeal, for staff.
      await supabase
        .from('voice_appeals')
        .update({ photo_url: photoUrl })
        .eq('id', result.data.appeal_id);
    }
    if (result.error) return respondToRule('voice_submit_appeal', result);
    // The resident should see the new appeal on the map and in the numbers right away.
    forgetPublicReports(territory);
    // The number and the secret link the resident keeps. Without them the appeal still counts.
    const ticket = result.data?.appeal_id
      ? await issueTicket(territory, 'voice_appeal', result.data.appeal_id)
      : null;
    return ticketJson({ ...result.data, ...ticket });
  }

  if (direction.module === 'waste_sites') {
    if (body?.category !== 'waste') {
      return NextResponse.json(
        { error: 'Здесь сейчас принимаются сообщения только о мусорных площадках.' },
        { status: 422 },
      );
    }
    const data = await readWasteWorkspace(territory);
    const point = { lat, lng };
    const nearest = (data?.sites ?? [])
      .map((site) => ({ site, distance: distanceM(point, site) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (!nearest || nearest.distance > NEAREST_SITE_M) {
      return NextResponse.json(
        { error: 'Рядом с этим местом нет площадки. Отметьте точку у контейнеров.' },
        { status: 422 },
      );
    }
    // The same rule a resident uses from the site's card: as an anonymous caller.
    const result = await supabase.rpc('waste_submit_status_as', {
      p_user_id: null,
      p_site_id: nearest.site.id,
      p_status: 'overflowing',
      p_photo_url: photoUrl,
      p_demo_role: null,
    });
    if (result.error) return respondToRule('waste_submit_status', result);
    forgetPublicReports(territory);
    const ticket = result.data?.report_id
      ? await issueTicket(territory, 'waste_report', result.data.report_id)
      : null;
    return ticketJson({ ok: true, site: nearest.site.code, ...ticket });
  }

  return NextResponse.json({ error: 'Эта территория не принимает обращения' }, { status: 422 });
}
