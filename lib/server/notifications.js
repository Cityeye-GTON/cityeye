/**
 * Notification outbox — enqueue + deliver.
 *
 * Write side (enqueueNotification):
 *   Called from request handlers synchronously. Writes to the
 *   `notification_events` table. Must be fast and side-effect-free beyond
 *   the insert so that the originating request can return quickly.
 *
 * Read/deliver side (deliverPendingNotifications):
 *   Called by a cron route. Picks up pending events, renders them, sends
 *   via Resend, and marks them sent/failed. Retry is at-least-once via
 *   `attempts` counter with a hard cap.
 */

import { createServerSupabaseClient } from './supabaseServer.js';
import { NOTIFICATIONS_ENABLED } from './featureFlags.js';

const RESEND_API_KEY = () => process.env.RESEND_API_KEY || '';
const RESEND_FROM = () => process.env.RESEND_FROM_EMAIL || 'CityEye <no-reply@cityeye.kz>';
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 25;
// Cap on how many events we send to Resend simultaneously. Their API has
// generous limits, but we don't want a single stuck cron invocation to open
// 25 sockets either.
const SEND_CONCURRENCY = 5;
// Per-call ceiling on the Resend HTTP request. Without this, one hung
// upstream socket eats the whole 300s function budget and starves the rest
// of the batch.
const SEND_TIMEOUT_MS = 15_000;
// If a row is stuck in `sending` longer than this, assume the worker that
// claimed it crashed mid-flight and re-queue. Cron runs every 2 min, so 10
// min is comfortably longer than any normal Resend call.
const SENDING_STALE_MS = 10 * 60 * 1000;

/* --------------------------------------------------------------- */
/*  Event kinds + renderers                                        */
/* --------------------------------------------------------------- */

const STATUS_LABELS = {
  new: 'Принято',
  submitted: 'Принято',
  in_progress: 'В работе',
  resolved: 'Решено',
  verified: 'Подтверждено AI',
  rejected: 'Отклонено',
};

function renderStatusChangedEmail({ report, previousStatus }) {
  const title = report?.detected_issue_title || report?.title || 'Ваше обращение';
  const next = STATUS_LABELS[report?.status] || report?.status || 'Обновлено';
  const prev = STATUS_LABELS[previousStatus] || previousStatus || '';
  const link = `https://cityeye.kz/feed?report=${report?.id || ''}`;

  const subject = `CityEye: "${title}" — ${next}`;
  const bodyText =
    `Статус вашего обращения изменился${prev ? ` (${prev} → ${next})` : ` на "${next}"`}.\n\n` +
    `Адрес: ${report?.address || '—'}\n` +
    (report?.ai_comment ? `Комментарий: ${report.ai_comment}\n` : '') +
    `\nПодробнее: ${link}`;

  const bodyHtml =
    `<p>Статус вашего обращения изменился${prev ? ` <b>${prev} → ${next}</b>` : ` на <b>${next}</b>`}.</p>` +
    `<p><b>Адрес:</b> ${escapeHtml(report?.address || '—')}</p>` +
    (report?.ai_comment ? `<p><b>Комментарий:</b> ${escapeHtml(report.ai_comment)}</p>` : '') +
    `<p><a href="${link}">Открыть в CityEye</a></p>`;

  return { subject, bodyText, bodyHtml };
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* --------------------------------------------------------------- */
/*  Write side                                                     */
/* --------------------------------------------------------------- */

/**
 * Enqueue a `report.status_changed` event. Silently no-ops when the
 * recipient can't be resolved or notifications are disabled — this is a
 * best-effort side channel, not a correctness-critical path.
 */
export async function enqueueReportStatusChanged({ report, previousStatus }) {
  if (!NOTIFICATIONS_ENABLED) return { enqueued: false, reason: 'disabled' };
  if (!report?.id) return { enqueued: false, reason: 'missing report' };
  if (!previousStatus || previousStatus === report.status) {
    return { enqueued: false, reason: 'no status change' };
  }

  const recipientEmail = report.user_email || null;
  if (!recipientEmail) return { enqueued: false, reason: 'no recipient' };

  const { subject, bodyText, bodyHtml } = renderStatusChangedEmail({ report, previousStatus });

  const supabase = createServerSupabaseClient();
  const { error } = await supabase.from('notification_events').insert({
    kind: 'report.status_changed',
    report_id: report.id,
    recipient_email: recipientEmail,
    recipient_role: report.reporter_role || 'citizen',
    subject,
    body_text: bodyText,
    body_html: bodyHtml,
    metadata: {
      previous_status: previousStatus,
      next_status: report.status,
    },
  });

  if (error) {
    console.warn('[notifications] enqueue failed:', error.message);
    return { enqueued: false, reason: error.message };
  }
  return { enqueued: true };
}

/* --------------------------------------------------------------- */
/*  Delivery side                                                  */
/* --------------------------------------------------------------- */

async function sendViaResend({ to, subject, text, html }) {
  const apiKey = RESEND_API_KEY();
  if (!apiKey) throw new Error('RESEND_API_KEY not set');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: RESEND_FROM(),
        to: [to],
        subject,
        text,
        html,
      }),
      signal: ctrl.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend ${res.status}: ${body.slice(0, 200)}`);
    }
    return await res.json().catch(() => ({}));
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`Resend timeout after ${SEND_TIMEOUT_MS}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function processOne(supabase, event) {
  await supabase
    .from('notification_events')
    .update({ status: 'sending', attempts: (event.attempts ?? 0) + 1 })
    .eq('id', event.id);

  try {
    if (!event.recipient_email) throw new Error('no recipient_email');
    await sendViaResend({
      to: event.recipient_email,
      subject: event.subject || 'CityEye',
      text: event.body_text || '',
      html: event.body_html || event.body_text || '',
    });

    await supabase
      .from('notification_events')
      .update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
      .eq('id', event.id);
    return 'sent';
  } catch (err) {
    const terminal = (event.attempts ?? 0) + 1 >= MAX_ATTEMPTS;
    await supabase
      .from('notification_events')
      .update({
        status: terminal ? 'failed' : 'pending',
        last_error: String(err.message || err).slice(0, 500),
      })
      .eq('id', event.id);
    return 'failed';
  }
}

/**
 * Pick up a batch of pending events, send them, update state.
 * Designed to be called by a cron route (Vercel Cron hits
 * /api/cron/notifications every minute, say).
 */
export async function deliverPendingNotifications({ limit = BATCH_SIZE } = {}) {
  if (!NOTIFICATIONS_ENABLED) {
    return { processed: 0, sent: 0, failed: 0, reason: 'disabled' };
  }

  const supabase = createServerSupabaseClient();

  // Recover stuck-sending rows: a previous worker claimed them but never
  // marked sent/failed (function crash, timeout). Without this they sit
  // forever invisible to the pending-fetch query.
  const staleCutoff = new Date(Date.now() - SENDING_STALE_MS).toISOString();
  await supabase
    .from('notification_events')
    .update({ status: 'pending' })
    .eq('status', 'sending')
    .lt('updated_at', staleCutoff)
    .lt('attempts', MAX_ATTEMPTS);

  // Claim a batch: move from pending → sending atomically-ish. We can't do
  // true SKIP LOCKED from here, so we tolerate the edge case of a double
  // send (idempotency is weak on email; acceptable for this use case).
  const { data: events, error } = await supabase
    .from('notification_events')
    .select('*')
    .in('status', ['pending', 'failed'])
    .lt('attempts', MAX_ATTEMPTS)
    .order('created_at', { ascending: true })
    .limit(limit);

  if (error) throw new Error(`notifications fetch: ${error.message}`);
  if (!events?.length) return { processed: 0, sent: 0, failed: 0 };

  let sent = 0;
  let failed = 0;

  // Bounded-concurrency worker pool — serial sends meant a 25-event batch
  // took 25× one Resend round-trip. With concurrency=5 we drain the queue
  // ~5× faster while still capping outbound load.
  const queue = events.slice();
  async function worker() {
    while (queue.length) {
      const event = queue.shift();
      const outcome = await processOne(supabase, event);
      if (outcome === 'sent') sent += 1;
      else failed += 1;
    }
  }
  const workers = Array.from({ length: Math.min(SEND_CONCURRENCY, events.length) }, () => worker());
  await Promise.all(workers);

  return { processed: events.length, sent, failed };
}
