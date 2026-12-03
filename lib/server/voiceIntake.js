/** Server side of reading a resident's own words: the model call and speech to text. */
import { speechToText } from '../../backend/src/alemServices.js';
import { buildIntakeMessages, parseIntake } from '../voice/intake.js';
import { alemText } from './alemText.js';

/** `timeoutMs` lets the bot keep the whole reading inside its time budget. */
export async function suggestIntake({ text, topics, lang, timeoutMs = 60_000 }) {
  const raw = await alemText(buildIntakeMessages(text, topics, lang), {
    maxTokens: 4000,
    timeoutMs,
  });
  return parseIntake(raw, topics);
}

/** Text of a voice message, or null on any error or empty result. */
export async function transcribeVoice(buffer, filename, { timeoutMs } = {}) {
  try {
    const text = await speechToText(buffer, filename, { timeoutMs });
    const trimmed = typeof text === 'string' ? text.trim() : '';
    return trimmed || null;
  } catch {
    return null;
  }
}
