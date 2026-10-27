#!/usr/bin/env node
/**
 * Backfill embeddings and verified_type for rows that already exist in
 * Supabase. Run once after applying 20260413_add_classifier_training.sql.
 *
 * Usage:
 *   SUPABASE_URL=...            \
 *   SUPABASE_SERVICE_ROLE_KEY=. \
 *   ALEM_API_KEY=.              \
 *   ALEM_EMBEDDER_API_KEY=.     \
 *   node scripts/backfillEmbeddings.mjs [--limit 500] [--dry]
 *
 * Flags:
 *   --limit N  : process at most N rows this run (default 500)
 *   --dry      : log what would be written, don't touch the DB
 *   --force    : recompute embeddings even when they already exist
 */

import { createClient } from '@supabase/supabase-js';
import { getEmbedding } from '../backend/src/alemServices.js';

const args = new Set(process.argv.slice(2));
const getArg = (name) => {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : null;
};

const LIMIT = Number(getArg('--limit') || 500);
const DRY = args.has('--dry');
const FORCE = args.has('--force');
// Hardcoded: reports.embedding is `vector(1024)` in the schema. If the
// embedder ever returns something else we MUST refuse to write — pgvector
// silently coerces shorter vectors but similarity queries will be garbage.
const EXPECTED_EMBED_DIM = 1024;

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function buildText(row) {
  return [row.comment, row.address, row.detected_issue_title, row.ai_comment, row.description]
    .filter(Boolean)
    .join(' | ')
    .trim();
}

async function main() {
  console.log(`[backfill] limit=${LIMIT} dry=${DRY} force=${FORCE}`);

  // Rows that need embedding — by default only those missing one.
  let query = supabase
    .from('reports')
    .select(
      'id, comment, address, detected_issue_title, ai_comment, description, type, status, embedding, verified_type',
    )
    .order('created_at', { ascending: false })
    .limit(LIMIT);

  if (!FORCE) query = query.is('embedding', null);

  const { data, error } = await query;
  if (error) {
    console.error('[backfill] fetch failed:', error.message);
    process.exit(1);
  }

  const rows = Array.isArray(data) ? data : [];
  console.log(`[backfill] ${rows.length} rows to process`);

  let embedded = 0;
  let seededLabel = 0;
  let skipped = 0;

  for (const row of rows) {
    const text = buildText(row);
    if (!text) {
      skipped += 1;
      continue;
    }

    let vec = null;
    try {
      vec = await getEmbedding(text);
    } catch (err) {
      console.warn(`[backfill] embed failed for ${row.id}:`, err.message);
      continue;
    }

    if (!Array.isArray(vec) || vec.length === 0) {
      skipped += 1;
      continue;
    }
    if (vec.length !== EXPECTED_EMBED_DIM) {
      console.error(
        `[backfill] dim mismatch for ${row.id}: got ${vec.length}, expected ${EXPECTED_EMBED_DIM} — aborting to avoid corrupting the table. Check ALEM_EMBEDDER_MODEL.`,
      );
      process.exit(2);
    }

    const patch = { embedding: vec };

    // Seed gold labels from already-verified rows. Idempotent.
    if (row.status === 'verified' && !row.verified_type && row.type) {
      patch.verified_type = row.type;
      patch.verified_at = new Date().toISOString();
      seededLabel += 1;
    }

    if (DRY) {
      console.log(
        `[backfill] DRY ${row.id} dims=${vec.length}${patch.verified_type ? ' +verified_type' : ''}`,
      );
      embedded += 1;
      continue;
    }

    const { error: upErr } = await supabase.from('reports').update(patch).eq('id', row.id);

    if (upErr) {
      console.warn(`[backfill] update failed for ${row.id}:`, upErr.message);
      continue;
    }

    embedded += 1;
    if (embedded % 25 === 0) console.log(`[backfill] progress: ${embedded}/${rows.length}`);
  }

  console.log(
    `[backfill] done: embedded=${embedded} seeded_labels=${seededLabel} skipped=${skipped}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
