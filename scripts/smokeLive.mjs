#!/usr/bin/env node
/**
 * A quick check of the live sites after a deploy. It only reads, except one
 * form post with the bot trap filled in, which the server drops unsaved.
 * Run: npm run smoke:live
 */
const ABAI = process.env.ABAI_URL ?? 'https://abai.cityeye-mvp.workers.dev';
const KONAEV = process.env.KONAEV_URL ?? 'https://konaev.cityeye-mvp.workers.dev';
const PUBLIC = process.env.PUBLIC_URL ?? 'https://cityeye.cityeye-mvp.workers.dev';
const NOBODY = '00000000-0000-4000-8000-000000000000';

let failed = 0;
function check(cond, label, detail = '') {
  console.log(`  ${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` (${detail})` : ''}`);
  if (!cond) failed += 1;
}

async function get(url, init) {
  const res = await fetch(url, { redirect: 'manual', ...init });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Pages are HTML.
  }
  return { res, text, json };
}

function hasKeyDeep(value, keys) {
  if (Array.isArray(value)) return value.some((item) => hasKeyDeep(item, keys));
  if (value && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, inner]) => keys.includes(key) || hasKeyDeep(inner, keys),
    );
  }
  return false;
}

async function checkPage(name, url) {
  console.log(`\n${name}: ${url}`);
  // The root sends visitors on to the direction's page; follow it.
  const { res } = await get(url, { redirect: 'follow' });
  check(res.status === 200, 'page answers 200', String(res.status));
  const h = res.headers;
  check(/max-age=\d+/.test(h.get('strict-transport-security') ?? ''), 'HTTPS only (HSTS)');
  check(h.get('x-content-type-options') === 'nosniff', 'nosniff');
  check(h.get('x-frame-options') === 'DENY', 'no embedding in other sites');
  check(
    (h.get('content-security-policy') ?? '').includes("frame-ancestors 'none'"),
    'CSP frame-ancestors',
  );
}

await checkPage('Голос района', ABAI);
{
  // The staff overview (notes, ratings, log) is not for visitors: residents read /api/public/*.
  const overview = await get(`${ABAI}/api/voice/directions/voice-abai?days=30`);
  check(
    overview.res.status === 403 && !Array.isArray(overview.json?.problems),
    'staff overview without sign-in is refused (403)',
    String(overview.res.status),
  );
  const fakeToken = await get(`${ABAI}/api/voice/directions/voice-abai?days=30`, {
    headers: { authorization: 'Bearer not-a-real-token', 'x-cityeye-direction-role': 'akimat' },
  });
  check(
    fakeToken.res.status === 403,
    'staff overview with a made-up token or demo role is refused (403)',
    String(fakeToken.res.status),
  );

  const trap = await get(`${ABAI}/api/voice/directions/voice-abai/resident`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ website: 'http://spam.example', appeal: {} }),
  });
  check(
    trap.res.status === 200 && trap.json?.appeal_id === null,
    'bot trap: dropped, nothing saved',
  );

  const anon = await get(`${ABAI}/api/voice/problems/${NOBODY}/dismiss`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'проверка доступа' }),
  });
  check(
    anon.res.status === 403,
    'staff action without sign-in is refused',
    String(anon.res.status),
  );

  const status = await get(`${ABAI}/api/voice/directions/voice-abai/resident?ids=${NOBODY}`);
  check(
    status.res.status === 200 && Array.isArray(status.json?.items),
    'resident status lookup works',
  );
}

await checkPage('Сайт для жителей', PUBLIC);
{
  const home = await get(PUBLIC, { redirect: 'follow' });
  // The residents' home is the overview itself, not a redirect.
  check(
    home.res.status === 200 &&
      new URL(home.res.url).pathname === '/' &&
      home.text.includes('Как это работает'),
    'home / is the overview',
    `${home.res.status} ${home.res.url}`,
  );
  const about = await get(`${PUBLIC}/about`);
  check(
    about.res.status === 200 &&
      about.text.includes('Кто отвечает') &&
      about.text.includes('Сроки решения'),
    '/about answers 200 with the rules',
    String(about.res.status),
  );
  // The bot webhook takes only Telegram's calls (the secret header). The update
  // is a harmless /start from a made-up chat; refused before it is read.
  const fakeUpdate = JSON.stringify({
    update_id: 1,
    message: { message_id: 1, chat: { id: -999000002, type: 'private' }, text: '/start' },
  });
  for (const [label, headers] of [
    ['without the secret', { 'content-type': 'application/json' }],
    [
      'with a wrong secret',
      { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
    ],
  ]) {
    const hook = await get(`${PUBLIC}/api/telegram/webhook`, {
      method: 'POST',
      headers,
      body: fakeUpdate,
    });
    check(hook.res.status === 401, `bot webhook ${label} is 401`, String(hook.res.status));
  }
  for (const path of ['/', '/map', '/about']) {
    const page = await get(`${PUBLIC}${path}`);
    check(!/Алматы|кейс/i.test(page.text), `${path}: no «Алматы» or «кейс»`);
  }
  const reports = await get(`${PUBLIC}/api/public/reports?territory=waste-konaev`);
  check(
    reports.res.status === 200 && Array.isArray(reports.json?.items),
    'territory reports load',
    String(reports.res.status),
  );
  check(
    !hasKeyDeep(reports.json, ['body', 'chat_id', 'reporter_name', 'email']),
    'no personal data in public reports',
  );
  for (const slug of ['voice-abai', 'waste-konaev']) {
    const stats = await get(`${PUBLIC}/api/public/stats?territory=${slug}`);
    const j = stats.json;
    check(stats.res.status === 200, `${slug}: stats answer 200`, String(stats.res.status));
    check(
      ['resolved', 'in_work', 'avg_days', 'overdue'].every((k) => typeof j?.[k] === 'number') &&
        typeof j?.prev?.resolved === 'number' &&
        Array.isArray(j?.recent_resolved),
      `${slug}: stats have numeric fields`,
    );
    check(
      !hasKeyDeep(j, ['body', 'address', 'description', 'user_name', 'chat_id']),
      `${slug}: no personal data in stats`,
    );
  }
  const noStats = await get(`${PUBLIC}/api/public/stats?territory=nope`);
  check(noStats.res.status === 404, 'stats: unknown territory is 404', String(noStats.res.status));
  const noPlace = await get(`${PUBLIC}/api/public/stats?territory=voice-abai&place=${NOBODY}`);
  check(
    noPlace.res.status === 404 && noPlace.json?.error === 'Место не найдено',
    'stats: unknown place is 404',
    String(noPlace.res.status),
  );
  const fresh = await get(`${PUBLIC}/api/public/stats?territory=voice-abai`);
  check(
    fresh.res.headers.get('cache-control') === 'no-store',
    'stats: not kept by browsers (no-store)',
    String(fresh.res.headers.get('cache-control')),
  );
  // «Поддержать»: only refusals; a real vote is never cast on live data.
  const supportUrl = (id) => `${PUBLIC}/api/public/problems/${id}/support`;
  const post = (url, body) =>
    get(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const unknown = await post(supportUrl(crypto.randomUUID()), {
    supporter: crypto.randomUUID(),
    on: true,
  });
  check(unknown.res.status === 404, 'support: unknown problem is 404', String(unknown.res.status));
  const garbage = await post(supportUrl(NOBODY), 'not json');
  check(garbage.res.status === 400, 'support: garbage body is 400', String(garbage.res.status));
  const staffScreen = await get(`${PUBLIC}/d/voice-abai/topics`, { redirect: 'follow' });
  check(
    !staffScreen.res.url.includes('/topics'),
    'staff screens are not on the residents site',
    staffScreen.res.url,
  );
  const signIn = await get(`${PUBLIC}/auth/sign-in`, { redirect: 'follow' });
  check(
    !signIn.res.url.includes('/auth/'),
    'no staff sign-in on the residents site',
    signIn.res.url,
  );
}

await checkPage('Мусорные площадки (сотрудники)', KONAEV);
{
  const { res, json } = await get(`${KONAEV}/api/waste/directions/waste-konaev`);
  check(
    res.status === 403 && !Array.isArray(json?.tasks),
    'waste workspace without sign-in is refused (403)',
    String(res.status),
  );
  const demo = await get(`${KONAEV}/api/waste/directions/waste-konaev`, {
    headers: { 'x-cityeye-direction-role': 'inspector' },
  });
  check(
    demo.res.status === 403,
    'a demo role is not accepted on the live site',
    String(demo.res.status),
  );
}

// The situation center is for signed-in leadership only.
for (const [name, base, path] of [
  ['voice', ABAI, 'voice/directions/voice-abai'],
  ['waste', KONAEV, 'waste/directions/waste-konaev'],
]) {
  const { res, json } = await get(`${base}/api/${path}/situation`);
  check(
    res.status === 401 && !json?.kpi,
    `${name} situation without sign-in is refused (401)`,
    String(res.status),
  );
}

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
