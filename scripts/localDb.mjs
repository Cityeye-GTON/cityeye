/**
 * A throwaway Postgres (PGlite, in memory) with every migration applied, for
 * access tests. Never connects anywhere.
 *
 * Supabase parts the migrations rely on are stand-ins: the roles, auth.uid(),
 * the storage tables and pg_cron. Supabase's default privileges matter most:
 * every new table and function is open to anon and authenticated until a
 * migration says otherwise, and a test without them would miss that.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { vector } from '@electric-sql/pglite-pgvector';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);

const SUPABASE_BASE = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema extensions;
create extension pgcrypto schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  )::uuid
$$;

create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  created_at timestamptz default now()
);
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;

create schema cron;
create table cron.job (
  jobid bigint primary key, jobname text, schedule text, command text, active boolean default true
);
create table cron.job_run_details (
  runid bigint primary key, jobid bigint, status text, start_time timestamptz
);
create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
create function cron.unschedule(text) returns boolean language sql as 'select true';
`;

export function migrationFiles() {
  return readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

/** @param {{ until?: string }} [options] stop before the first migration at or after this prefix */
export async function createLocalDb({ until } = {}) {
  const db = await PGlite.create({ extensions: { pgcrypto, vector } });
  await db.exec(SUPABASE_BASE);
  for (const name of migrationFiles()) {
    if (until && name >= until) break;
    await applyMigration(db, name);
  }
  return db;
}

export async function applyMigration(db, name) {
  // pg_cron does not exist here; cron.schedule above stands in for it.
  const sql = readFileSync(new URL(name, MIGRATIONS), 'utf8').replace(
    /create extension if not exists pg_cron[^;]*;/i,
    '',
  );
  try {
    await db.exec(sql);
  } catch (error) {
    throw new Error(`${name}: ${error.message}`);
  }
}

/**
 * Run one statement the way the Supabase API does: as the caller's role, with
 * their id. Always rolled back unless `commit` is set.
 * @returns {Promise<{ rows?: object[], affected?: number, error?: string, code?: string }>}
 */
export async function runAs(db, { role, userId = null, commit = false }, sql, params = []) {
  await db.exec('begin');
  try {
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(userId ? { sub: userId, role } : { role }),
    ]);
    await db.exec(`set local role ${role}`);
    const result = await db.query(sql, params);
    await db.exec(commit ? 'commit' : 'rollback');
    return { rows: result.rows, affected: result.affectedRows };
  } catch (error) {
    await db.exec('rollback');
    return { error: error.message, code: error.code };
  }
}
