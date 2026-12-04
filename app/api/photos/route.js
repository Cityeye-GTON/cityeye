import { NextResponse } from 'next/server';
import {
  cleanPhoto,
  MAX_PHOTO_BYTES,
  readLimited,
  storePhoto,
} from '../../../lib/server/photos.js';
import { enforceSharedRateLimit, rateLimitResponse } from '../../../lib/server/rateLimit.js';
import { getBearerToken, requireAuthenticatedRequest } from '../../../lib/server/requestAuth.js';
import { createServiceSupabaseClient } from '../../../lib/server/supabaseServer.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SLUG = /^[a-z0-9-]{1,64}$/;
const PREFIX = /^[a-z]{1,20}$/;

/**
 * Upload one photo (the body is the file). With ?territory= it belongs to a
 * resident's report there, and in «Голос района» that makes it private. The
 * client never chooses the bucket.
 */
export async function POST(request) {
  // Staff in one office share an address, so a verified account has its own limit.
  let userId = null;
  if (getBearerToken(request.headers.get('authorization'))) {
    try {
      userId = (await requireAuthenticatedRequest(request)).profile.id;
    } catch (error) {
      return NextResponse.json(
        { error: 'Войдите в аккаунт ещё раз' },
        { status: error.statusCode || 401 },
      );
    }
  }
  const limit = await enforceSharedRateLimit(request, {
    bucket: userId ? 'photo-account' : 'photo',
    max: userId ? 100 : 15,
    windowSec: 600,
    userId,
    failClosed: true,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const territory = request.nextUrl.searchParams.get('territory');
  const prefix = request.nextUrl.searchParams.get('prefix') ?? 'report';
  if ((territory !== null && !SLUG.test(territory)) || !PREFIX.test(prefix)) {
    return NextResponse.json({ error: 'Неверный запрос' }, { status: 400 });
  }

  try {
    const supabase = createServiceSupabaseClient();
    let isPrivate = false;
    if (territory !== null) {
      const { data, error } = await supabase
        .from('directions')
        .select('module')
        .eq('slug', territory)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return NextResponse.json({ error: 'Территория не найдена' }, { status: 404 });
      // Private unless the territory is known to show its photos.
      isPrivate = data.module !== 'waste_sites';
    }

    const body = await readLimited(request);
    if (!body) {
      return NextResponse.json(
        { error: `Фото больше ${MAX_PHOTO_BYTES / 1024 / 1024} МБ` },
        { status: 413 },
      );
    }
    const photo = cleanPhoto(body);
    if (!photo) {
      return NextResponse.json(
        { error: 'Этот формат не подходит. Выберите фото JPEG, PNG или WebP.' },
        { status: 415 },
      );
    }
    return NextResponse.json(
      { photo: await storePhoto(supabase, photo, { prefix, isPrivate }) },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('[photos] upload failed:', error.message);
    return NextResponse.json({ error: 'Не удалось загрузить фото' }, { status: 500 });
  }
}
