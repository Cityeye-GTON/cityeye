#!/usr/bin/env node
/**
 * Экспорт verified reports в JSONL для fine-tune Qwen2.5-7B (LoRA).
 *
 * Берёт из Supabase все reports со status IN (verified, resolved) и
 * verified_type IS NOT NULL, обогащает контекстом Almaty KB, пишет
 * instruction-style JSONL с полями {instruction, input, output}.
 *
 * Usage:
 *   SUPABASE_URL=...
 *   SUPABASE_SERVICE_ROLE_KEY=...
 *   node scripts/exportTrainingData.mjs [--out data/train.jsonl] [--limit 5000] [--min-confidence high]
 */

import { createClient } from '@supabase/supabase-js';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildRoutingContext } from '../backend/src/almatyKnowledge.js';

function getArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 ? process.argv[idx + 1] : fallback;
}
const args = new Set(process.argv.slice(2));

const OUT = getArg('--out', 'data/train.jsonl');
const LIMIT = Number(getArg('--limit', 5000));
const MIN_CONF = getArg('--min-confidence', null); // 'high' | 'medium'
const DRY = args.has('--dry');

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const INSTRUCTION =
  'Ты классифицируешь городские обращения жителей Алматы. Верни JSON с полями type, severity, detected_issue_title, ai_comment, risk_for, recommended_action, estimated_fix_time, responsible_dept.';

function confidenceRank(label) {
  return { high: 3, medium: 2, low: 1 }[String(label || '').toLowerCase()] || 0;
}

function buildInput(row, kb) {
  const parts = [
    `Адрес: ${row.address || 'не указан'}`,
    `Описание: ${row.comment || row.description || 'не указано'}`,
    `Кто подал: ${row.reporter_role || 'citizen'}`,
    `Фото: ${row.image_url ? 'да' : 'нет'}`,
  ];
  if (kb?.district) parts.push(`Район: ${kb.district}`);
  if (kb?.streetCategoryLabel) parts.push(`Категория улицы: ${kb.streetCategoryLabel}`);
  return parts.join('\n');
}

function buildOutput(row, kb) {
  return {
    type: row.verified_type || row.type,
    severity: String(row.severity || 'medium').toLowerCase(),
    detected_issue_title: row.detected_issue_title || '',
    ai_comment: row.ai_comment || '',
    risk_for: row.risk_for || '',
    recommended_action: row.recommended_action || '',
    estimated_fix_time: row.estimated_fix_time || kb?.slaText || '',
    responsible_dept: row.responsible_dept || kb?.primaryDepartment || '',
  };
}

async function main() {
  console.log(`[export] out=${OUT} limit=${LIMIT} minConfidence=${MIN_CONF || 'any'} dry=${DRY}`);

  let query = supabase
    .from('reports')
    .select(
      'id, type, verified_type, severity, address, comment, description, reporter_role, image_url, detected_issue_title, ai_comment, risk_for, recommended_action, estimated_fix_time, responsible_dept, confidence_label, lat, lng, status, created_at',
    )
    .in('status', ['verified', 'resolved'])
    .not('verified_type', 'is', null)
    .order('created_at', { ascending: false })
    .limit(LIMIT);

  const { data, error } = await query;
  if (error) {
    console.error('[export] fetch failed:', error.message);
    process.exit(1);
  }
  const rows = Array.isArray(data) ? data : [];
  console.log(`[export] fetched ${rows.length} candidates`);

  const minRank = confidenceRank(MIN_CONF);
  const lines = [];
  const stats = { kept: 0, skipped_confidence: 0, skipped_empty: 0 };

  for (const row of rows) {
    if (minRank > 0 && confidenceRank(row.confidence_label) < minRank) {
      stats.skipped_confidence++;
      continue;
    }
    if (!row.comment && !row.description && !row.detected_issue_title) {
      stats.skipped_empty++;
      continue;
    }
    const kb = buildRoutingContext({
      type: row.verified_type || row.type,
      severity: row.severity,
      address: row.address || '',
      reporterRole: row.reporter_role || 'citizen',
      lat: row.lat,
      lng: row.lng,
    });
    lines.push(
      JSON.stringify({
        instruction: INSTRUCTION,
        input: buildInput(row, kb),
        output: JSON.stringify(buildOutput(row, kb)),
        meta: {
          id: row.id,
          confidence: row.confidence_label || null,
          created_at: row.created_at,
        },
      }),
    );
    stats.kept++;
  }

  if (!DRY) {
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8');
    console.log(`[export] wrote ${lines.length} lines → ${OUT}`);
  } else {
    console.log(`[export] DRY — would write ${lines.length} lines`);
  }
  console.log('[export] stats:', stats);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
