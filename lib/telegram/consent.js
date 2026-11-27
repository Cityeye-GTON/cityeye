/**
 * Consent to personal data processing, asked once per chat for each version
 * of the text. Without it the bot takes no appeal.
 */
import { PUBLIC_SITE_URL } from '../site.js';

/** Change it when the consent text changes: every chat is asked again. */
export const CONSENT_VERSION = '2026-11-27';

export const CONSENT_YES = 'cs:yes';
export const CONSENT_NO = 'cs:no';

const PRIVACY_URL = `${PUBLIC_SITE_URL}/privacy`;

const RU = {
  ask: [
    'Перед обращением — согласие на обработку данных.',
    '',
    'Мы сохраним то, что вы пришлёте: тему, фото, место, описание и номер этого чата. Это нужно, чтобы передать обращение ответственной службе и сообщить вам о ходе работы. Имя и телефон не нужны.',
    '',
    `Подробнее: ${PRIVACY_URL}`,
    '',
    'Вы согласны?',
  ].join('\n'),
  yes: 'Согласен',
  no: 'Не согласен',
  declined:
    'Понимаем. Обращение без согласия на обработку данных принять нельзя. Если передумаете, нажмите «📝 Сообщить о проблеме».',
  saved: 'Согласие уже сохранено.',
  already: 'Согласие уже дано, обращение можно продолжить.',
};

// A draft for a native speaker to review.
const KK = {
  ask: [
    'Өтініш алдында — деректерді өңдеуге келісім.',
    '',
    'Сіз жіберген мәліметтерді сақтаймыз: тақырып, фото, орын, сипаттама және осы чаттың нөмірі. Бұл өтінішті жауапты қызметке жеткізу және жұмыстың барысы туралы сізге хабарлау үшін қажет. Аты-жөні мен телефон қажет емес.',
    '',
    `Толығырақ: ${PRIVACY_URL}`,
    '',
    'Келісесіз бе?',
  ].join('\n'),
  yes: 'Келісемін',
  no: 'Келіспеймін',
  declined:
    'Түсінікті. Деректерді өңдеуге келісімсіз өтінішті қабылдау мүмкін емес. Ойыңыз өзгерсе, «📝 Мәселе туралы хабарлау» батырмасын басыңыз.',
  saved: 'Келісім бұрын сақталған.',
  already: 'Келісім бұрын берілген, өтінішті жалғастыруға болады.',
};

export const CONSENT_TEXTS = { ru: RU, kk: KK };

export const consentText = (lang) => (lang === 'kk' ? KK : RU);

export function isConsentCallback(data) {
  return data === CONSENT_YES || data === CONSENT_NO;
}

/** The consent question with its two buttons. */
export async function askConsent(chatId, { tg, lang }, extraRows = []) {
  const TEXT = consentText(lang);
  await tg.sendMessage(chatId, TEXT.ask, {
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [
          { text: TEXT.yes, callback_data: CONSENT_YES },
          { text: TEXT.no, callback_data: CONSENT_NO },
        ],
        ...extraRows,
      ],
    },
  });
}
