#!/usr/bin/env node
/**
 * Accounts for showing the staff sites on demo day: one per role in each
 * pilot. They go through the same steps as an accepted invite (confirmed user,
 * active profile, a role in the direction) and every change is logged.
 * Emails are on the reserved example.org domain: no mail is ever sent.
 *
 *   node --env-file=.env.local scripts/demoAccounts.mjs          create, write passwords
 *   node --env-file=.env.local scripts/demoAccounts.mjs --remove delete them all
 *
 * Passwords are written to ~/cityeye-demo-accounts.txt (mode 600), never printed.
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const ACCOUNTS = [
  ['voice-abai', 'leader', 'Демо: Руководство (Абай)'],
  ['voice-abai', 'akimat', 'Демо: Акимат (Абай)'],
  ['voice-abai', 'service', 'Демо: Служба (Абай)'],
  ['voice-abai', 'operator', 'Демо: Оператор (Абай)'],
  ['waste-konaev', 'leader', 'Демо: Руководство (Қонаев)'],
  ['waste-konaev', 'akimat', 'Демо: Акимат (Қонаев)'],
  ['waste-konaev', 'inspector', 'Демо: Инспектор (Қонаев)'],
  ['waste-konaev', 'carrier', 'Демо: Перевозчик (Қонаев)'],
];
const emailOf = (slug, role) => `demo.${role}.${slug}@example.org`;
const OUT = join(homedir(), 'cityeye-demo-accounts.txt');

const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

async function directionId(slug) {
  const { data, error } = await admin.from('directions').select('id').eq('slug', slug).single();
  if (error) throw new Error(`${slug}: ${error.message}`);
  return data.id;
}

async function findUser(email) {
  for (let page = 1; page < 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const user = data.users.find((item) => item.email === email);
    if (user) return user;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function log(direction, summary, details) {
  await admin.from('automation_log').insert({
    direction_id: direction,
    is_automatic: false,
    rule: 'member_changed',
    summary,
    entity_type: 'direction_member',
    details,
  });
}

async function create() {
  const lines = [
    'CityEye: демо-аккаунты для показа. Удалить после демо-дня:',
    '  node --env-file=.env.local scripts/demoAccounts.mjs --remove',
    '',
  ];
  for (const [slug, role, name] of ACCOUNTS) {
    const email = emailOf(slug, role);
    const password = randomBytes(12).toString('base64url');
    const direction = await directionId(slug);
    const existing = await findUser(email);
    const { data, error } = existing
      ? await admin.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
      : await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: name },
        });
    if (error) throw new Error(`${email}: ${error.message}`);
    const userId = data.user.id;
    const { error: profileError } = await admin
      .from('profiles')
      .upsert({ id: userId, email, name, role: 'citizen', status: 'active' }, { onConflict: 'id' });
    if (profileError) throw new Error(profileError.message);
    const { error: memberError } = await admin
      .from('direction_members')
      .upsert({ direction_id: direction, user_id: userId, role }, { onConflict: 'direction_id,user_id' });
    if (memberError) throw new Error(memberError.message);
    await log(direction, `Демо-аккаунт для показа: ${name}`, { email, role, demo_account: true });
    const site =
      slug === 'voice-abai'
        ? 'https://abai.cityeye-mvp.workers.dev'
        : 'https://konaev.cityeye-mvp.workers.dev';
    lines.push(`${name}\n  сайт:   ${site}/auth/sign-in\n  почта:  ${email}\n  пароль: ${password}\n`);
    console.log(`ok ${name}`);
  }
  writeFileSync(OUT, lines.join('\n'), { mode: 0o600 });
  console.log(`passwords written to ${OUT}`);
}

async function remove() {
  for (const [slug, role, name] of ACCOUNTS) {
    const user = await findUser(emailOf(slug, role));
    if (!user) continue;
    const direction = await directionId(slug);
    await admin.from('direction_members').delete().eq('user_id', user.id);
    await admin.from('profiles').delete().eq('id', user.id);
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw new Error(error.message);
    await log(direction, `Демо-аккаунт удалён: ${name}`, { role, demo_account: true });
    console.log(`removed ${name}`);
  }
}

(process.argv.includes('--remove') ? remove() : create()).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
