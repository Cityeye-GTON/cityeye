/**
 * The Қонаев screen. In Қонаев a resident reports a container site by the QR
 * code on its sign; the bot takes no «Голос района» appeals there. Every way
 * into an appeal (menu, /new, «Сообщить») shows this screen for a chat that
 * chose Қонаев, until the resident changes the territory.
 */
import { PUBLIC_SITE_URL } from '../site.js';
import { menuLabels } from './menu.js';

/** «Мои обращения» and «Сменить территорию» on this screen (residentEntry.js). */
export const MY_APPEALS = 'rs:my';
export const CHANGE_TERRITORY = 'rs:terr';

const RU = {
  konaevIntro:
    'В Қонаеве бот принимает сообщения о контейнерных площадках. Отсканируйте QR-код на табличке площадки камерой телефона — бот откроет эту площадку.',
  myAppeals: '📋 Мои обращения',
  findByNumber: '🔎 Найти по номеру',
};

// A draft for a native speaker to review.
const KK = {
  konaevIntro:
    'Қонаевта бот контейнер алаңдары туралы хабарламаларды қабылдайды. Алаң тақтайшасындағы QR-кодты телефон камерасымен сканерлеңіз — бот сол алаңды ашады.',
  myAppeals: '📋 Менің өтініштерім',
  findByNumber: '🔎 Нөмір бойынша табу',
};

export const KONAEV_TEXTS = { ru: RU, kk: KK };

/** Did this chat choose Қонаев? */
export const isKonaev = (session) => session?.resident_territory === 'konaev';

export async function showKonaev(chatId, { tg, lang }) {
  const TEXT = lang === 'kk' ? KK : RU;
  await tg.sendMessage(chatId, TEXT.konaevIntro, {
    reply_markup: {
      inline_keyboard: [
        [{ text: TEXT.myAppeals, callback_data: MY_APPEALS }],
        [{ text: TEXT.findByNumber, url: `${PUBLIC_SITE_URL}/my` }],
        [{ text: menuLabels(lang).territory, callback_data: CHANGE_TERRITORY }],
      ],
    },
  });
}
