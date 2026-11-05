#!/usr/bin/env node
/**
 * A password link for someone in a direction, for when nobody can sign in to make
 * one in "Настройки". The link gives access, so send it only to that person.
 *
 * Run: node --env-file=.env.local scripts/resetStaffPassword.mjs <email> <direction-slug> [site]
 */
import { createClient } from '@supabase/supabase-js';

const DEFAULT_SITE = 'https://cityeye.cityeye-mvp.workers.dev';
const [email, slug, site = DEFAULT_SITE] = process.argv.slice(2);
if (!email || !slug) {
  console.error('Usage: resetStaffPassword.mjs <email> <direction-slug> [site]');
  process.exit(1);
}

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Supabase URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });
const { data: profile } = await supabase
  .from('profiles')
  .select('id')
  .eq('email', email.trim().toLowerCase())
  .maybeSingle();
if (!profile) {
  console.error('No account with that email.');
  process.exit(1);
}

const { data, error } = await supabase.rpc('direction_create_reset', {
  p_direction_slug: slug,
  p_user_id: profile.id,
  p_actor_role: 'akimat',
  p_actor_user_id: null,
  p_via_demo: false,
});
if (error) {
  console.error(error.message);
  process.exit(1);
}
console.log(`${site.replace(/\/$/, '')}/invite/${data.token}`);
