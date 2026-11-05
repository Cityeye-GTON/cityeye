#!/usr/bin/env node
/**
 * Name the first person in a direction, who can then add everyone else in
 * "Настройки". They must have signed in to the site once.
 *
 * Run: node --env-file=.env.local scripts/addDirectionMember.mjs <email> <direction-slug> [role]
 */
import { createClient } from '@supabase/supabase-js';

const [email, slug, role = 'akimat'] = process.argv.slice(2);
if (!email || !slug) {
  console.error('Usage: addDirectionMember.mjs <email> <direction-slug> [role]');
  process.exit(1);
}

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Supabase URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const { error } = await createClient(url, key, { auth: { persistSession: false } }).rpc(
  'direction_set_member',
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
console.log(`Done: ${role} in ${slug}`);
