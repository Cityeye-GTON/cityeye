#!/usr/bin/env node
/**
 * Make the first invitation link for a direction. That person can then invite
 * everyone else in "Настройки". The link gives access, so send it only to them.
 *
 * Run: node --env-file=.env.local scripts/inviteStaff.mjs <email> <direction-slug> [role] [site]
 */
import { createClient } from '@supabase/supabase-js';

const DEFAULT_SITE = 'https://cityeye.cityeye-mvp.workers.dev';
const [email, slug, role = 'akimat', site = DEFAULT_SITE] = process.argv.slice(2);
if (!email || !slug) {
  console.error('Usage: inviteStaff.mjs <email> <direction-slug> [role] [site]');
  process.exit(1);
}

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Supabase URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const { data, error } = await createClient(url, key, { auth: { persistSession: false } }).rpc(
  'direction_create_invite',
  {
    p_direction_slug: slug,
    p_email: email,
    p_role: role,
    p_actor_role: 'akimat',
    p_actor_user_id: null,
    p_via_demo: false,
  },
);

if (error) {
  console.error(error.message);
  process.exit(1);
}
console.log(`${site.replace(/\/$/, '')}/invite/${data.token}`);
