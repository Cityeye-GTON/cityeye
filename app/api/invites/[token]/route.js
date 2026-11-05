import { NextResponse } from 'next/server';
import { enforceRateLimit, rateLimitResponse } from '../../../../lib/server/rateLimit.js';
import {
  createServerSupabaseClient,
  createServiceSupabaseClient,
} from '../../../../lib/server/supabaseServer.js';
import { respondToRule } from '../../../../lib/server/wasteActions.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MIN_PASSWORD_LENGTH = 10;
const MAX_NAME_LENGTH = 200;
const INVALID = { error: 'Ссылка недействительна: она уже использована, отозвана или устарела.' };

async function readInvite(supabase, token) {
  const { data, error } = await supabase.rpc('direction_read_invite', { p_token: token });
  if (error) throw new Error(error.message);
  return data;
}

/** What the invitation page shows. Reading never uses the link up. */
export async function GET(request, { params }) {
  const limit = await enforceRateLimit(request, { bucket: 'invite-read', max: 30, windowSec: 60 });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { token } = await params;
  try {
    const invite = await readInvite(createServiceSupabaseClient(), token);
    if (!invite) return NextResponse.json(INVALID, { status: 410 });
    return NextResponse.json({
      email: invite.email,
      role: invite.role,
      purpose: invite.purpose,
      direction: invite.direction,
      // Someone who already has an account proves it with their password.
      has_account: Boolean(invite.user_id && invite.confirmed),
    });
  } catch (error) {
    console.error('[invite] read failed:', error.message);
    return NextResponse.json({ error: 'Не удалось проверить ссылку' }, { status: 500 });
  }
}

/**
 * Accept: make sure the account exists, then join the direction. A confirmed
 * account has to give its password, so a link can't be used to take one over.
 * An unconfirmed one was never proven to belong to anyone, so the invited
 * person may set its password.
 */
export async function POST(request, { params }) {
  const limit = await enforceRateLimit(request, {
    bucket: 'invite-accept',
    max: 10,
    windowSec: 60,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const { token } = await params;
  const body = await request.json().catch(() => ({}));
  const password = typeof body?.password === 'string' ? body.password : '';
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, MAX_NAME_LENGTH) : '';

  try {
    const admin = createServiceSupabaseClient();
    const invite = await readInvite(admin, token);
    if (!invite) return NextResponse.json(INVALID, { status: 410 });

    let userId = invite.user_id;
    if (invite.purpose === 'reset') {
      if (!userId) return NextResponse.json(INVALID, { status: 410 });
      if (password.length < MIN_PASSWORD_LENGTH) {
        return NextResponse.json(
          { error: `Пароль должен быть не короче ${MIN_PASSWORD_LENGTH} знаков` },
          { status: 400 },
        );
      }
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) throw new Error(error.message);
    } else if (userId && invite.confirmed) {
      const { error } = await createServerSupabaseClient().auth.signInWithPassword({
        email: invite.email,
        password,
      });
      if (error) return NextResponse.json({ error: 'Неверный пароль' }, { status: 401 });
    } else {
      if (password.length < MIN_PASSWORD_LENGTH) {
        return NextResponse.json(
          { error: `Пароль должен быть не короче ${MIN_PASSWORD_LENGTH} знаков` },
          { status: 400 },
        );
      }
      if (!name) return NextResponse.json({ error: 'Укажите имя' }, { status: 400 });

      const attributes = {
        password,
        email_confirm: true,
        user_metadata: { full_name: name },
      };
      const { data, error } = userId
        ? await admin.auth.admin.updateUserById(userId, attributes)
        : await admin.auth.admin.createUser({ email: invite.email, ...attributes });
      if (error) throw new Error(error.message);
      userId = data.user.id;
    }

    const { error: profileError } = await admin
      .from('profiles')
      .upsert(
        { id: userId, email: invite.email, name: name || null, role: 'citizen', status: 'active' },
        { onConflict: 'id', ignoreDuplicates: true },
      );
    if (profileError) throw new Error(profileError.message);

    return respondToRule(
      'direction_accept_invite',
      await admin.rpc('direction_accept_invite', { p_token: token, p_user_id: userId }),
    );
  } catch (error) {
    console.error('[invite] accept failed:', error.message);
    return NextResponse.json({ error: 'Не удалось принять приглашение' }, { status: 500 });
  }
}
