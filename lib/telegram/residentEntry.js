/**
 * Where a resident comes in: a link from the site (?start=abai / ?start=konaev)
 * or the territory buttons. Область Абай takes appeals in the bot; in Қонаев a
 * resident reports a container site by its QR code, as before.
 */
import { PUBLIC_SITE_URL } from '../site.js';
import { CONSENT_VERSION, CONSENT_YES, consentText, isConsentCallback } from './consent.js';
import { mainMenu } from './menu.js';
import { CLEARED, listMyAppeals, MY_REPORT, startReport, startVoice } from './voiceFlow.js';

/** The bot's territory names and the directions behind them. */
export const TERRITORY_SLUGS = { abai: 'voice-abai', konaev: 'waste-konaev' };

const TERRITORY_PREFIX = 'terr:';
const MY_APPEALS = 'rs:my';

const RU = {
  chooseTerritory: 'Выберите территорию:',
  abai: 'Область Абай',
  konaev: 'Қонаев',
  konaevIntro:
    'В Қонаеве бот принимает сообщения о контейнерных площадках. Отсканируйте QR-код на табличке площадки камерой телефона — бот откроет эту площадку.',
  myAppeals: '📋 Мои обращения',
  findByNumber: '🔎 Найти по номеру',
};

// A draft for a native speaker to review.
const KK = {
  chooseTerritory: 'Аумақты таңдаңыз:',
  abai: 'Абай облысы',
  konaev: 'Қонаев',
  konaevIntro:
    'Қонаевта бот контейнер алаңдары туралы хабарламаларды қабылдайды. Алаң тақтайшасындағы QR-кодты телефон камерасымен сканерлеңіз — бот сол алаңды ашады.',
  myAppeals: '📋 Менің өтініштерім',
  findByNumber: '🔎 Нөмір бойынша табу',
};

export const RESIDENT_TEXTS = { ru: RU, kk: KK };

const textFor = (lang) => (lang === 'kk' ? KK : RU);

export function isResidentCallback(data) {
  return (
    typeof data === 'string' &&
    (isConsentCallback(data) ||
      data.startsWith(TERRITORY_PREFIX) ||
      data === MY_APPEALS ||
      data === MY_REPORT)
  );
}

/** «Область Абай» / «Қонаев». Whatever draft there was is dropped. */
export async function askTerritory(chatId, { tg, store, lang }) {
  const TEXT = textFor(lang);
  await store.saveSession(chatId, { ...CLEARED, site_id: null, status: null });
  await tg.sendMessage(chatId, TEXT.chooseTerritory, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: TEXT.abai, callback_data: `${TERRITORY_PREFIX}abai` },
          { text: TEXT.konaev, callback_data: `${TERRITORY_PREFIX}konaev` },
        ],
      ],
    },
  });
}

async function showKonaev(chatId, { tg, lang }) {
  const TEXT = textFor(lang);
  await tg.sendMessage(chatId, TEXT.konaevIntro, {
    reply_markup: {
      inline_keyboard: [
        [{ text: TEXT.myAppeals, callback_data: MY_APPEALS }],
        [{ text: TEXT.findByNumber, url: `${PUBLIC_SITE_URL}/my` }],
      ],
    },
  });
}

/** A territory chosen by link or button: any draft is dropped, then its screen. */
export async function enterTerritory(chatId, territory, deps) {
  if (!Object.hasOwn(TERRITORY_SLUGS, territory)) {
    await askTerritory(chatId, deps);
    return;
  }
  await deps.store.saveSession(chatId, {
    ...CLEARED,
    site_id: null,
    status: null,
    resident_territory: territory,
  });
  if (territory === 'konaev') await showKonaev(chatId, deps);
  else await startVoice(chatId, TERRITORY_SLUGS[territory], deps);
}

/**
 * «Согласен»: saved once (a repeat is harmless), then the topics. A stale
 * button pressed later leaves the draft in progress alone.
 */
async function acceptConsent(chatId, query, deps) {
  const { tg, store, lang } = deps;
  const session = await store.getSession(chatId);
  await store.saveConsent(chatId, CONSENT_VERSION);
  if (query.message?.message_id && tg.clearButtons) {
    await tg.clearButtons(chatId, query.message.message_id).catch(() => {});
  }
  if (session?.voice_step === 'consent' && session.voice_slug) {
    await startVoice(chatId, session.voice_slug, deps);
  } else {
    await tg.sendMessage(chatId, consentText(lang).saved);
  }
}

/**
 * «Не согласен»: no appeal; the draft is dropped. An old button pressed after
 * consent was given changes nothing (withdrawing consent goes through the akimat,
 * as /privacy says).
 */
async function declineConsent(chatId, deps) {
  const { tg, store, lang } = deps;
  if (await store.hasConsent(chatId, CONSENT_VERSION)) {
    await tg.sendMessage(chatId, consentText(lang).already);
    return;
  }
  const session = await store.getSession(chatId);
  if (session?.voice_step) await store.saveSession(chatId, CLEARED);
  await tg.sendMessage(chatId, consentText(lang).declined, { reply_markup: mainMenu(lang, true) });
}

export async function handleResidentCallback(query, deps) {
  const chatId = query.message?.chat?.id;
  await deps.tg.answerCallback(query.id);
  if (!chatId) return;

  if (isConsentCallback(query.data)) {
    if (query.data === CONSENT_YES) await acceptConsent(chatId, query, deps);
    else await declineConsent(chatId, deps);
    return;
  }
  if (query.data === MY_APPEALS) {
    await listMyAppeals(chatId, deps);
    return;
  }
  if (query.data === MY_REPORT) {
    await startReport(chatId, deps);
    return;
  }
  await enterTerritory(chatId, query.data.slice(TERRITORY_PREFIX.length), deps);
}
