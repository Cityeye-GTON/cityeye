#!/usr/bin/env node
/** The «Проверить тему» queue: order, labels, settings, both languages. Run: node scripts/testTopicReview.mjs */
import { STAFF_MESSAGES } from '../lib/i18n/staffMessages.js';
import {
  REVIEW_HOURS_DEFAULT,
  REVIEW_HOURS_MAX,
  REVIEW_HOURS_MIN,
  REVIEW_ROLES,
  reviewHours,
  reviewHoursValid,
  reviewNotes,
  sortReviewQueue,
} from '../lib/voice/topicReview.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const queue = sortReviewQueue([
  { id: 'b', created_at: '2026-12-03T10:00:00Z' },
  { id: 'a', created_at: '2026-12-03T08:00:00Z' },
  { id: 'c', created_at: '2026-12-03T10:00:00Z' },
  { id: 'd', created_at: '2026-12-02T23:00:00Z' },
]);
assert(queue.map((row) => row.id).join() === 'd,a,b,c', 'oldest first, ties by id');

const input = [{ id: 'x', created_at: '2026-12-03T10:00:00Z' }];
assert(sortReviewQueue(input) !== input, 'does not reorder the caller’s array');
assert(sortReviewQueue(null).length === 0, 'no list is an empty queue');

assert(
  reviewNotes({ topic_confidence: 'high' }).join() === 'review.suggested',
  'a confident suggestion is marked as suggested',
);
assert(
  reviewNotes({ topic_confidence: 'low' }).join() === 'review.suggested,review.unsure',
  'an unsure suggestion says so',
);
assert(
  reviewNotes({ topic_confidence: null }).join() === 'review.suggested',
  'no confidence: only «suggested»',
);

assert(REVIEW_HOURS_DEFAULT === 4, 'four hours by default');
assert(REVIEW_HOURS_MIN === 1 && REVIEW_HOURS_MAX === 48, 'hours from 1 to 48');
assert(
  reviewHours({}) === 4 && reviewHours({ topic_review_hours: 12 }) === 12,
  'hours from settings',
);
assert(reviewHours({ topic_review_hours: 'x' }) === 4, 'odd value falls back to the default');
assert(
  reviewHoursValid(1) && reviewHoursValid(48) && !reviewHoursValid(0) && !reviewHoursValid(49),
  'hours bounds',
);
assert(!reviewHoursValid(2.5) && !reviewHoursValid('4'), 'whole numbers only');
assert(REVIEW_ROLES.join() === 'operator,akimat', 'operator and akimat check topics');

const reviewKeys = (lang) =>
  Object.keys(STAFF_MESSAGES[lang])
    .filter((key) => key.startsWith('review.') || key.startsWith('reviewSettings.'))
    .sort();
const ru = reviewKeys('ru');
const kk = reviewKeys('kk');
assert(ru.length >= 10, 'review texts exist');
assert(ru.join() === kk.join(), 'Russian and Kazakh review texts have the same keys');
assert(STAFF_MESSAGES.ru['review.suggested'] === 'Предложено автоматически', 'suggested label');
assert(STAFF_MESSAGES.ru['review.unsure'] === 'Не уверен', 'unsure label');
assert(STAFF_MESSAGES.ru['review.title'] === 'Проверить тему ({n})', 'queue title with count');
assert(
  STAFF_MESSAGES.ru['reviewSettings.direct'] === 'Отправлять в службу сразу, без проверки',
  'direct setting label',
);
assert(
  STAFF_MESSAGES.ru['reviewSettings.hours'] === 'Через сколько часов отправлять без проверки',
  'hours setting label',
);
const noAi = (text) => !/(^|[^а-яё])ИИ([^а-яё]|$)|\bAI\b|ЖИ/u.test(text);
assert(
  [...ru.map((key) => STAFF_MESSAGES.ru[key]), ...kk.map((key) => STAFF_MESSAGES.kk[key])].every(
    noAi,
  ),
  'no «ИИ» in the review texts',
);

if (failed) {
  console.error(`\n${failed} topic review test(s) failed`);
  process.exit(1);
}
console.log('\nTopic review tests passed');
