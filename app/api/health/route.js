import { NextResponse } from 'next/server';
import {
  isConfigured,
  isOcrConfigured,
  isSttConfigured,
  hasFallback,
  breakerSnapshot,
} from '../../../backend/src/alemServices.js';
import { isRagConfigured } from '../../../backend/src/ragService.js';
import { getEmbedding } from '../../../backend/src/alemServices.js';
import { createServerSupabaseClient } from '../../../lib/server/supabaseServer.js';
import { rejectUnauthorizedCron } from '../../../lib/server/cronAuth.js';
import { analyzeCacheBackend } from '../../../lib/server/analyzeCache.js';

const EXPECTED_EMBED_DIM = 1024;

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function serviceStatus(configured, name) {
  return {
    name,
    status: configured ? 'ready' : 'not_configured',
    configured,
  };
}

export async function GET(request) {
  const url = new URL(request.url);
  const deep = url.searchParams.get('deep') === 'true';
  // The deep check calls paid services: only the scheduled probe may run it.
  if (deep) {
    const rejected = rejectUnauthorizedCron(request);
    if (rejected) return rejected;
  }

  const alemKey = process.env.ALEM_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;

  const analyzeProvider = alemKey ? 'alem' : anthropicKey ? 'anthropic' : 'mock';
  const analyzeModel =
    analyzeProvider === 'alem'
      ? process.env.ALEM_MODEL || 'qwen3'
      : analyzeProvider === 'anthropic'
        ? process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest'
        : 'mock-triage';

  const services = [
    serviceStatus(isConfigured(), 'llm (Qwen3 / Anthropic fallback)'),
    serviceStatus(isOcrConfigured(), 'ocr (DeepSeek Vision)'),
    serviceStatus(Boolean(process.env.ALEM_EMBEDDER_API_KEY), 'embedder (text-1024)'),
    serviceStatus(Boolean(process.env.ALEM_RERANKER_API_KEY), 'reranker'),
    serviceStatus(isSttConfigured(), 'stt (Speech-to-Text)'),
    serviceStatus(hasFallback(), 'anthropic fallback'),
    serviceStatus(isRagConfigured(), 'ragflow (knowledge base)'),
    serviceStatus(Boolean(process.env.LANGFUSE_SECRET_KEY), 'langfuse (observability)'),
    serviceStatus(
      Boolean(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL),
      'supabase',
    ),
  ];

  const configuredCount = services.filter((s) => s.configured).length;
  const totalServices = services.length;

  const pipeline = {
    triage: isConfigured() ? 'operational' : 'degraded',
    verify: isOcrConfigured() ? 'operational' : 'disabled',
    dedup: Boolean(process.env.ALEM_EMBEDDER_API_KEY) ? 'operational' : 'disabled',
    assistant: isConfigured() ? 'operational' : 'rule_engine_only',
    speech: isSttConfigured() ? 'operational' : 'disabled',
    routing_kb: isRagConfigured() ? 'rag_enhanced' : 'rules_only',
  };

  // Circuit breaker state — surfaces if any upstream is currently
  // short-circuited because of recent failures.
  const breakers = breakerSnapshot();
  const openBreakers = Object.entries(breakers)
    .filter(([, s]) => s.open)
    .map(([n]) => n);

  const result = {
    ok: openBreakers.length === 0,
    runtime: 'next-app-router',
    timestamp: new Date().toISOString(),
    uptime_seconds: Math.round(process.uptime()),
    analyze_provider: analyzeProvider,
    analyze_model: analyzeModel,
    services_configured: `${configuredCount}/${totalServices}`,
    services,
    pipeline,
    analyze_cache: analyzeCacheBackend(),
    breakers,
    ...(openBreakers.length > 0 ? { degraded: openBreakers } : {}),
  };

  // Deep health check: actually ping each service
  if (deep) {
    const checks = [];

    if (alemKey) {
      checks.push(
        pingService('alem_llm', async () => {
          const res = await fetch('https://llm.alem.ai/v1/models', {
            headers: { Authorization: `Bearer ${alemKey}` },
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return 'reachable';
        }),
      );
    }

    if (process.env.ALEM_OCR_API_KEY) {
      checks.push(
        pingService('alem_ocr', async () => {
          const res = await fetch('https://llm.alem.ai/v1/models', {
            headers: { Authorization: `Bearer ${process.env.ALEM_OCR_API_KEY}` },
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return 'reachable';
        }),
      );
    }

    if (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) {
      const sbUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
      checks.push(
        pingService('supabase', async () => {
          // The PostgREST root/OpenAPI endpoint requires an elevated key.
          // Probe a real, read-only table request with the public key instead.
          const res = await fetch(`${sbUrl.replace(/\/$/, '')}/rest/v1/reports?select=id&limit=1`, {
            headers: {
              apikey:
                process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
            },
            signal: AbortSignal.timeout(5000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return 'reachable';
        }),
      );
    }

    // Pgvector dim sanity: a single bad migration that changes embedding
    // size silently breaks dedup + case-memory. We probe both the embedder
    // (real vector) and the reports table (stored vectors) and compare.
    if (
      process.env.ALEM_EMBEDDER_API_KEY &&
      (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)
    ) {
      checks.push(
        pingService('pgvector_dim', async () => {
          const vec = await getEmbedding('healthcheck');
          const liveDim = Array.isArray(vec) ? vec.length : 0;
          if (!liveDim) throw new Error('embedder returned empty vector');
          if (liveDim !== EXPECTED_EMBED_DIM) {
            throw new Error(`embedder dim ${liveDim} ≠ expected ${EXPECTED_EMBED_DIM}`);
          }
          const supabase = createServerSupabaseClient();
          const { data, error } = await supabase
            .from('reports')
            .select('embedding')
            .not('embedding', 'is', null)
            .limit(1)
            .maybeSingle();
          if (error) throw new Error(`reports probe: ${error.message}`);
          if (data?.embedding) {
            const stored = Array.isArray(data.embedding)
              ? data.embedding
              : typeof data.embedding === 'string'
                ? data.embedding.replace(/[\[\]]/g, '').split(',')
                : [];
            if (stored.length && stored.length !== liveDim) {
              throw new Error(`stored dim ${stored.length} ≠ live ${liveDim}`);
            }
          }
          return `dim=${liveDim}`;
        }),
      );
    }

    if (checks.length > 0) {
      result.deep_checks = await Promise.all(checks);
    }
  }

  return NextResponse.json(result);
}

async function pingService(name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    return { name, status: 'ok', latency_ms: Date.now() - start, detail };
  } catch (err) {
    return { name, status: 'error', latency_ms: Date.now() - start, error: err.message };
  }
}
