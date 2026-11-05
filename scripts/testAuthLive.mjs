#!/usr/bin/env node
/**
 * Accounts, roles, invitations and password links against a running site and the
 * real database. Creates temporary accounts on example.invalid and removes them.
 *
 * Needs a running app, so it isn't part of test:all.
 *
 * Run: E2E_ORIGIN=https://your-site node --env-file=.env.local scripts/testAuthLive.mjs
 */
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const ORIGIN = (process.env.E2E_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
const API = `${ORIGIN}/api`;
const VOICE = 'voice-abai';
const WASTE = 'waste-konaev';

const URL_ = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const admin = createClient(URL_, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const tag = randomBytes(3).toString('hex');
const mail = (name) => `test-${name}-${tag}@example.invalid`;
const newPassword = () => randomBytes(18).toString('base64url');

let failed = 0;
function check(ok, label, extra = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` ${extra}`}`);
  if (!ok) failed += 1;
}

const anon = () => createClient(URL_, anonKey, { auth: { persistSession: false } });

async function call(token, method, path, body, headers = {}) {
  const res = await fetch(`${API}/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

async function signIn(email, password) {
  const { data, error } = await anon().auth.signInWithPassword({ email, password });
  return error ? null : data.session.access_token;
}

const role = async (token, slug) => (await call(token, 'GET', `directions/${slug}/me`)).json?.role;
const tokenOf = (link) => link.split('/invite/')[1];

async function firstInvite(email, slug, inviteRole = 'akimat') {
  const { data, error } = await admin.rpc('direction_create_invite', {
    p_direction_slug: slug,
    p_email: email,
    p_role: inviteRole,
    p_actor_role: 'akimat',
    p_actor_user_id: null,
    p_via_demo: false,
  });
  if (error) throw new Error(error.message);
  return data.token;
}

const accept = (token, body) => call(null, 'POST', `invites/${token}`, body);

async function cleanup() {
  const { data: profiles } = await admin
    .from('profiles')
    .select('id')
    .like('email', `test-%-${tag}@example.invalid`);
  const { data: invites } = await admin
    .from('direction_invites')
    .select('id')
    .like('email', `test-%-${tag}@example.invalid`);

  for (const { id } of invites ?? []) {
    await admin.from('automation_log').delete().eq('details->>invite_id', id);
  }
  await admin.from('direction_invites').delete().like('email', `test-%-${tag}@example.invalid`);

  for (const { id } of profiles ?? []) {
    await admin.from('automation_log').delete().eq('details->>user_id', id);
    await admin.from('direction_members').delete().eq('user_id', id);
    await admin.from('profiles').delete().eq('id', id);
    await admin.auth.admin.deleteUser(id);
  }
  console.log(`\nremoved ${profiles?.length ?? 0} temporary accounts`);
}

try {
  const bossEmail = mail('boss');
  const bossPassword = newPassword();

  console.log('invitation');
  const bossInvite = await firstInvite(bossEmail, VOICE);
  const preview = await call(null, 'GET', `invites/${bossInvite}`);
  check(preview.status === 200 && preview.json.has_account === false, 'link shows a new account');
  check(preview.json.token === undefined, 'reading does not repeat the token');
  check(
    (await accept(bossInvite, { name: '', password: bossPassword })).status === 400,
    'name is required',
  );
  check(
    (await accept(bossInvite, { name: 'Б', password: 'short' })).status === 400,
    'short password is refused',
  );
  const accepted = await accept(bossInvite, { name: 'Босс', password: bossPassword });
  check(
    accepted.status === 200 && accepted.json.slug === VOICE,
    'accepted',
    JSON.stringify(accepted),
  );
  check(
    (await accept(bossInvite, { name: 'Б', password: bossPassword })).status === 410,
    'link works once',
  );
  check((await call(null, 'GET', 'invites/nonsense')).status === 410, 'unknown link is refused');

  const boss = await signIn(bossEmail, bossPassword);
  check(Boolean(boss), 'can sign in with the new password');
  check((await role(boss, VOICE)) === 'akimat', 'has the role');
  check((await role(boss, WASTE)) === 'resident', 'has none in the other direction');
  const mine = await call(boss, 'GET', 'me/directions');
  check(
    mine.json?.items?.length === 1 && mine.json.items[0].slug === VOICE,
    'lists own directions',
  );

  console.log('own profile is closed');
  const bossClient = anon();
  await bossClient.auth.signInWithPassword({ email: bossEmail, password: bossPassword });
  const { data: me } = await bossClient.auth.getUser();
  check(
    Boolean(
      (await bossClient.from('profiles').update({ role: 'government' }).eq('id', me.user.id)).error,
    ),
    'cannot raise own role',
  );
  check(
    Boolean((await bossClient.from('direction_members').select('role')).error),
    'members table is closed',
  );
  check(
    Boolean((await bossClient.from('direction_invites').select('id')).error),
    'invites table is closed',
  );
  check(
    Boolean(
      (
        await bossClient.rpc('direction_create_invite', {
          p_direction_slug: VOICE,
          p_email: mail('x'),
          p_role: 'akimat',
          p_actor_role: 'akimat',
          p_actor_user_id: null,
          p_via_demo: false,
        })
      ).error,
    ),
    'cannot call the invite function directly',
  );

  console.log('inviting staff');
  const workerEmail = mail('worker');
  const workerPassword = newPassword();
  const wrongRole = await call(boss, 'POST', `directions/${VOICE}/invites`, {
    email: workerEmail,
    role: 'carrier',
  });
  check(wrongRole.status === 400, 'a role from another module is refused');
  const badMail = await call(boss, 'POST', `directions/${VOICE}/invites`, {
    email: 'nope',
    role: 'operator',
  });
  check(badMail.status === 400, 'a bad email is refused');

  const firstLink = await call(boss, 'POST', `directions/${VOICE}/invites`, {
    email: workerEmail,
    role: 'operator',
  });
  check(
    firstLink.status === 200 && firstLink.json.link.includes('/invite/'),
    'makes a link',
    JSON.stringify(firstLink),
  );
  const list = await call(boss, 'GET', `directions/${VOICE}/members`);
  check(
    list.json?.invites?.some((item) => item.email === workerEmail),
    'pending invitation is listed',
  );
  check(
    JSON.stringify(list.json).includes(tokenOf(firstLink.json.link)) === false,
    'list holds no links',
  );

  const secondLink = await call(boss, 'POST', `directions/${VOICE}/invites`, {
    email: workerEmail,
    role: 'operator',
  });
  check(
    (await call(null, 'GET', `invites/${tokenOf(firstLink.json.link)}`)).status === 410,
    'a new link replaces the old one',
  );

  const revoked = await call(boss, 'DELETE', `directions/${VOICE}/invites`, {
    id: secondLink.json.id,
  });
  check(revoked.status === 200, 'revokes a link');
  check(
    (await call(null, 'GET', `invites/${tokenOf(secondLink.json.link)}`)).status === 410,
    'revoked link stops working',
  );

  const thirdLink = await call(boss, 'POST', `directions/${VOICE}/invites`, {
    email: workerEmail,
    role: 'operator',
  });
  const joined = await accept(tokenOf(thirdLink.json.link), {
    name: 'Оператор',
    password: workerPassword,
  });
  check(joined.status === 200, 'the person joins', JSON.stringify(joined));
  const worker = await signIn(workerEmail, workerPassword);
  check((await role(worker, VOICE)) === 'operator', 'gets the role');
  check(
    (
      await call(boss, 'POST', `directions/${VOICE}/invites`, {
        email: workerEmail,
        role: 'service',
      })
    ).status === 400,
    'no second invitation for someone already here',
  );

  console.log('what a role can do');
  check(
    (await call(worker, 'GET', `voice/directions/${VOICE}/appeals`)).status === 200,
    'operator reads appeals',
  );
  check(
    (await call(worker, 'GET', `directions/${VOICE}/members`)).status === 403,
    'operator cannot see staff',
  );
  check(
    (
      await call(worker, 'POST', `directions/${VOICE}/invites`, {
        email: mail('y'),
        role: 'akimat',
      })
    ).status === 403,
    'operator cannot invite',
  );
  check(
    (
      await call(worker, 'POST', `directions/${VOICE}/settings`, {
        settings: { systemic_radius_m: 400 },
      })
    ).status === 403,
    'operator cannot change settings',
  );
  check(
    (await call(boss, 'GET', `directions/${WASTE}/members`)).status === 403,
    'akimat here cannot manage another direction',
  );
  const claimed = await call(worker, 'GET', `directions/${VOICE}/members`, null, {
    'x-cityeye-direction-role': 'akimat',
  });
  check(claimed.status === 403, 'a demo role header does not help an account');
  check(
    (
      await call(null, 'GET', `directions/${VOICE}/members`, null, {
        'x-cityeye-direction-role': 'akimat',
      })
    ).status === 403,
    'a demo role cannot see staff',
  );
  check(
    (
      await call(
        null,
        'POST',
        `directions/${VOICE}/invites`,
        { email: mail('z'), role: 'akimat' },
        { 'x-cityeye-direction-role': 'akimat' },
      )
    ).status === 403,
    'a demo role cannot invite',
  );

  console.log('existing account');
  const wasteInvite = await firstInvite(workerEmail, WASTE, 'inspector');
  const wastePreview = await call(null, 'GET', `invites/${wasteInvite}`);
  check(wastePreview.json?.has_account === true, 'link recognises the account');
  check(
    (await accept(wasteInvite, { name: 'x', password: newPassword() })).status === 401,
    'a link cannot take an account over',
  );
  check(Boolean(await signIn(workerEmail, workerPassword)), 'the password has not changed');
  check(
    (await accept(wasteInvite, { password: workerPassword })).status === 200,
    'own password accepts it',
  );
  check((await role(worker, WASTE)) === 'inspector', 'gets the second role');

  console.log('password links');
  const { data: workerProfile } = await admin
    .from('profiles')
    .select('id')
    .eq('email', workerEmail)
    .single();
  const blocked = await call(boss, 'POST', `directions/${VOICE}/members/reset`, {
    user_id: workerProfile.id,
  });
  check(blocked.status === 403, 'not for someone who also works in a direction you do not run');
  check(
    (await call(worker, 'POST', `directions/${VOICE}/members/reset`, { user_id: workerProfile.id }))
      .status === 403,
    'not by an operator',
  );

  const { error: leftWaste } = await admin.rpc('direction_remove_member', {
    p_direction_slug: WASTE,
    p_user_id: workerProfile.id,
    p_actor_role: 'akimat',
    p_actor_user_id: null,
    p_via_demo: false,
  });
  check(!leftWaste, 'leaves the other direction', leftWaste?.message);

  const reset = await call(boss, 'POST', `directions/${VOICE}/members/reset`, {
    user_id: workerProfile.id,
  });
  check(reset.status === 200, 'makes a password link', JSON.stringify(reset));
  const resetToken = tokenOf(reset.json.link);
  const resetPreview = await call(null, 'GET', `invites/${resetToken}`);
  check(resetPreview.json?.purpose === 'reset', 'link says what it is for');
  check(
    (await accept(resetToken, { password: 'short' })).status === 400,
    'short password is refused',
  );
  const changed = newPassword();
  check((await accept(resetToken, { password: changed })).status === 200, 'sets the new password');
  check(!(await signIn(workerEmail, workerPassword)), 'the old password stops working');
  const afterReset = await signIn(workerEmail, changed);
  check(Boolean(afterReset), 'the new one works');
  check((await role(afterReset, VOICE)) === 'operator', 'the role is unchanged');
  check((await accept(resetToken, { password: newPassword() })).status === 410, 'link works once');

  console.log('task assignee');
  const { data: wasteDirection } = await admin
    .from('directions')
    .select('id')
    .eq('slug', WASTE)
    .single();
  const { data: openTask } = await admin
    .from('waste_tasks')
    .select('id,assignee_id,assigned_at,waste_sites!inner(direction_id)')
    .eq('waste_sites.direction_id', wasteDirection.id)
    .neq('status', 'done')
    .limit(1)
    .single();
  const inspectorEmail = mail('inspector');
  const carrierEmail = mail('carrier');
  const otherCarrierEmail = mail('other');
  const staffPassword = newPassword();
  for (const [email, staffRole] of [
    [inspectorEmail, 'inspector'],
    [carrierEmail, 'carrier'],
    [otherCarrierEmail, 'carrier'],
  ]) {
    // Directly, not by invitation: those are limited per minute and are tested above.
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password: staffPassword,
      email_confirm: true,
    });
    if (createError) throw new Error(createError.message);
    await admin
      .from('profiles')
      .insert({ id: created.user.id, email, name: staffRole, role: 'citizen', status: 'active' });
    const { error: memberError } = await admin.rpc('direction_set_member', {
      p_direction_slug: WASTE,
      p_email: email,
      p_role: staffRole,
      p_actor_role: 'akimat',
      p_actor_user_id: null,
      p_via_demo: false,
    });
    if (memberError) throw new Error(memberError.message);
  }
  const inspector = await signIn(inspectorEmail, staffPassword);
  const carrier = await signIn(carrierEmail, staffPassword);
  const otherCarrier = await signIn(otherCarrierEmail, staffPassword);
  const { data: carrierProfile } = await admin
    .from('profiles')
    .select('id')
    .eq('email', carrierEmail)
    .single();
  const assignPath = `waste/tasks/${openTask.id}/assign`;

  check(
    (await call(null, 'POST', assignPath, { assignee_id: carrierProfile.id })).status === 403,
    'a visitor cannot assign',
  );
  check(
    (await call(carrier, 'POST', assignPath, { assignee_id: carrierProfile.id })).status === 403,
    'a carrier cannot assign',
  );
  check(
    (await call(inspector, 'POST', assignPath, { assignee_id: me.user.id })).status === 400,
    'only a carrier can be the assignee',
  );
  const carriersList = await call(inspector, 'GET', `directions/${WASTE}/carriers`);
  check(
    carriersList.json?.items?.some((item) => item.id === carrierProfile.id),
    'inspector sees carriers',
  );
  check(!JSON.stringify(carriersList.json).includes('@'), 'the list holds no emails');
  check(
    (await call(null, 'GET', `directions/${WASTE}/carriers`)).status === 403,
    'a visitor cannot list carriers',
  );
  check(
    (await call(inspector, 'POST', assignPath, { assignee_id: carrierProfile.id })).status === 200,
    'inspector assigns',
  );
  const closePath = `waste/tasks/${openTask.id}/close`;
  check(
    (await call(otherCarrier, 'POST', closePath, {})).status === 403,
    'another carrier cannot close it',
  );
  check((await call(carrier, 'POST', closePath, {})).status !== 403, 'the assignee is not refused');
  check(
    (await call(inspector, 'POST', assignPath, { assignee_id: null })).status === 200,
    'inspector takes it off',
  );
  await admin
    .from('waste_tasks')
    .update({ assignee_id: openTask.assignee_id, assigned_at: openTask.assigned_at })
    .eq('id', openTask.id);
  await admin
    .from('automation_log')
    .delete()
    .eq('rule', 'task_assigned')
    .eq('entity_id', openTask.id);

  console.log('site history');
  const { data: someSite } = await admin
    .from('waste_sites')
    .select('id')
    .eq('direction_id', wasteDirection.id)
    .limit(1)
    .single();
  const history = await call(inspector, 'GET', `waste/sites/${someSite.id}/history`);
  check(history.status === 200 && Array.isArray(history.json.items), 'inspector reads it');
  check(
    (await call(null, 'GET', `waste/sites/${someSite.id}/history`)).status === 403,
    'a visitor cannot',
  );
  check(
    (await call(boss, 'GET', `waste/sites/${someSite.id}/history`)).status === 403,
    'nor someone from another direction',
  );

  console.log('problem updates');
  const { data: voiceDirection } = await admin
    .from('directions')
    .select('id')
    .eq('slug', VOICE)
    .single();
  const { data: problem } = await admin
    .from('voice_problems')
    .select('id,in_progress_at')
    .eq('direction_id', voiceDirection.id)
    .eq('status', 'open')
    .limit(1)
    .single();
  const updatesPath = `voice/problems/${problem.id}/updates`;
  const before = await admin
    .from('voice_problem_updates')
    .select('id')
    .eq('problem_id', problem.id);
  check(
    (await call(null, 'POST', updatesPath, { note: 'x' })).status === 403,
    'a visitor cannot comment',
  );
  check(
    (await call(afterReset, 'POST', updatesPath, { note: 'x' })).status === 403,
    'an operator cannot comment',
  );
  check(
    (await call(boss, 'GET', `voice/problems/${problem.id}/appeals`)).status === 200,
    'staff read its appeals',
  );
  check(
    (await call(null, 'GET', `voice/problems/${problem.id}/appeals`)).status === 403,
    'a visitor cannot read its appeals',
  );
  const posted = await call(boss, 'POST', updatesPath, { note: 'Звоните +77011234567' });
  check(posted.status === 200, 'akimat can post', JSON.stringify(posted));
  const after = await admin
    .from('voice_problem_updates')
    .select('id,note')
    .eq('problem_id', problem.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .single();
  check(!after.data.note.includes('77011234567'), 'phone numbers are scrubbed');
  const { data: refreshed } = await admin
    .from('voice_problems')
    .select('in_progress_at')
    .eq('id', problem.id)
    .single();
  check(Boolean(refreshed.in_progress_at), 'the problem is in progress');
  check(
    (await call(boss, 'POST', updatesPath, { note: '' })).status === 400,
    'a comment needs text once in progress',
  );
  const keep = (before.data ?? []).map((row) => row.id);
  const { data: all } = await admin
    .from('voice_problem_updates')
    .select('id')
    .eq('problem_id', problem.id);
  for (const { id } of all) {
    if (!keep.includes(id)) await admin.from('voice_problem_updates').delete().eq('id', id);
  }
  await admin
    .from('voice_problems')
    .update({ in_progress_at: problem.in_progress_at })
    .eq('id', problem.id);
  await admin
    .from('automation_log')
    .delete()
    .eq('rule', 'problem_updated')
    .eq('entity_id', problem.id);

  console.log('connecting telegram');
  check(
    (await call(null, 'GET', 'me/telegram')).status === 401,
    'a visitor has no telegram status',
  );
  check((await call(null, 'POST', 'me/telegram')).status === 401, 'a visitor cannot make a link');
  const tgStatus = await call(boss, 'GET', 'me/telegram');
  check(tgStatus.json?.linked === false, 'a new account is not connected');
  check(!JSON.stringify(tgStatus.json).includes('chat'), 'the status holds no chat id');
  const tgLink = await call(boss, 'POST', 'me/telegram');
  check(
    tgLink.status === 200 && /start=link_[0-9a-f]{40}$/.test(tgLink.json.link),
    'makes a link',
    JSON.stringify(tgLink),
  );

  console.log('changing and removing staff');
  check(
    (
      await call(boss, 'POST', `directions/${VOICE}/members`, {
        email: workerEmail,
        role: 'service',
      })
    ).status === 200,
    'changes a role',
  );
  check((await role(afterReset, VOICE)) === 'service', 'new role applies at once');
  check(
    (await call(boss, 'DELETE', `directions/${VOICE}/members`, { user_id: workerProfile.id }))
      .status === 200,
    'removes someone',
  );
  check((await role(afterReset, VOICE)) === 'resident', 'access ends at once');

  const others = await admin
    .from('direction_members')
    .select('user_id,directions!inner(slug)')
    .eq('directions.slug', VOICE)
    .eq('role', 'akimat')
    .neq('user_id', me.user.id);
  if ((others.data ?? []).length === 0) {
    check(
      (await call(boss, 'DELETE', `directions/${VOICE}/members`, { user_id: me.user.id }))
        .status === 400,
      'last akimat cannot leave',
    );
  } else {
    console.log('  - last akimat check skipped: this direction has other akimat accounts');
  }
} catch (error) {
  console.log('ERROR', error.message);
  failed += 1;
} finally {
  await cleanup();
}

console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
