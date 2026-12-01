import { NextResponse } from 'next/server';
import { isSttConfigured, speechToText } from '../../../backend/src/alemServices.js';
import { validateSpeechPayload } from '../../../lib/server/apiValidation.js';
import {
  enforceRateLimit,
  enforceSharedRateLimit,
  rateLimitResponse,
} from '../../../lib/server/rateLimit.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request) {
  const rl = await enforceRateLimit(request, { bucket: 'stt', max: 20, windowSec: 60 });
  if (!rl.allowed) return rateLimitResponse(rl);

  if (!isSttConfigured()) {
    return NextResponse.json(
      { error: 'Speech-to-text not configured (ALEM_STT_API_KEY missing)' },
      { status: 503 },
    );
  }

  // Recognition is paid, so all copies of the site share this limit.
  const shared = await enforceSharedRateLimit(request, {
    bucket: 'stt',
    max: 60,
    windowSec: 600,
    failClosed: true,
  });
  if (!shared.allowed) return rateLimitResponse(shared);

  try {
    const body = validateSpeechPayload(await request.json().catch(() => ({})));
    const filename = body.filename || 'audio.webm';
    const audioBuffer = Buffer.from(body.audio_base64, 'base64');
    const text = await speechToText(audioBuffer, filename);
    return NextResponse.json({ text, language: 'auto' });
  } catch (error) {
    console.error('STT error:', error.message);
    return NextResponse.json(
      {
        error: error.statusCode ? 'Invalid speech payload' : 'Speech-to-text failed',
        detail: error.message,
      },
      { status: error.statusCode || 500 },
    );
  }
}
