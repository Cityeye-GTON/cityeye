/**
 * Carriers in Telegram: see their tasks, take one, send the "after" photo,
 * ask for more time; employees approve or refuse that request. A chat acts
 * only as the account linked to it, and the database checks the role again.
 */
import { buildDayRouteUrl, buildRouteUrl, orderRoute } from '../waste/rules.js';
import { mainMenu, menuLabels } from './menu.js';

const RU = {
  notLinked:
    'Чтобы работать с заданиями здесь, подключите аккаунт: на сайте CityEye откройте «Настройки» → Telegram.',
  notFound: 'Задание не найдено.',
  notYours: 'Это задание назначено другому перевозчику.',
  notOpen: 'Задание уже не открыто: фото получено или задание закрыто.',
  carrierOnly: 'Это может сделать только перевозчик этого направления.',
  taken: 'Задание ваше. Срок: {due}.',
  alreadyTaken: 'Задание уже за вами. Срок: {due}.',
  askPhoto: 'Пришлите фото площадки после вывоза.',
  photoSaved: 'Фото получено, задание передано сотруднику на проверку. Спасибо!',
  needPhoto: 'Пришлите фото, или нажмите «Отмена».',
  askHours: 'На сколько продлить срок?',
  askReason: 'Коротко напишите причину. Её увидит сотрудник, который решает.',
  needReason: 'Напишите причину текстом, хотя бы несколько слов.',
  requested: 'Просьба отправлена. Ответ придёт сюда.',
  cancelled: 'Отменено.',
  noTasks: 'Открытых заданий нет.',
  tasksTitle: 'Ваши открытые задания ({n}):',
  dayRoute: '🗺 Маршрут на день',
  overdue: 'просрочено',
  unassigned: 'без исполнителя',
  due: 'до {due}',
  taskCard: 'Площадка {code}, {address}\nСрок: {due}',
  hours: '+{n} ч',
  take: '✅ Беру',
  done: '📷 Вывезено',
  route: '🗺 Маршрут',
  more: '⏳ Нужно больше времени',
  approved: 'Срок продлён до {due}. Перевозчику сообщили.',
  refused: 'В продлении отказано. Перевозчику сообщили.',
  alreadyDecided: 'По этой просьбе уже решили.',
  staffOnly: 'Решение о продлении принимает сотрудник акимата или инспектор.',
};

// A draft for a native speaker to review.
const KK = {
  notLinked:
    'Мұнда тапсырмалармен жұмыс істеу үшін аккаунтты қосыңыз: CityEye сайтында «Баптаулар» → Telegram ашыңыз.',
  notFound: 'Тапсырма табылмады.',
  notYours: 'Бұл тапсырма басқа тасымалдаушыға тағайындалған.',
  notOpen: 'Тапсырма енді ашық емес: фото алынды немесе тапсырма жабылды.',
  carrierOnly: 'Мұны тек осы бағыттың тасымалдаушысы жасай алады.',
  taken: 'Тапсырма сіздікі. Мерзімі: {due}.',
  alreadyTaken: 'Тапсырма сізде тұр. Мерзімі: {due}.',
  askPhoto: 'Әкетілгеннен кейінгі алаңның фотосын жіберіңіз.',
  photoSaved: 'Фото алынды, тапсырма қызметкерге тексеруге берілді. Рахмет!',
  needPhoto: 'Фото жіберіңіз немесе «Болдырмау» батырмасын басыңыз.',
  askHours: 'Мерзімді қаншаға ұзарту керек?',
  askReason: 'Себебін қысқаша жазыңыз. Оны шешім қабылдайтын қызметкер көреді.',
  needReason: 'Себебін мәтінмен, кемінде бірнеше сөзбен жазыңыз.',
  requested: 'Өтініш жіберілді. Жауап осында келеді.',
  cancelled: 'Болдырылмады.',
  noTasks: 'Ашық тапсырмалар жоқ.',
  tasksTitle: 'Сіздің ашық тапсырмаларыңыз ({n}):',
  dayRoute: '🗺 Күнделікті бағыт',
  overdue: 'мерзімі өтті',
  unassigned: 'орындаушысыз',
  due: '{due} дейін',
  taskCard: 'Алаң {code}, {address}\nМерзімі: {due}',
  hours: '+{n} сағ',
  take: '✅ Аламын',
  done: '📷 Әкетілді',
  route: '🗺 Бағыт',
  more: '⏳ Көбірек уақыт',
  approved: 'Мерзім {due} дейін ұзартылды. Тасымалдаушыға хабарланды.',
  refused: 'Ұзартудан бас тартылды. Тасымалдаушыға хабарланды.',
  alreadyDecided: 'Бұл өтініш бойынша шешім қабылданған.',
  staffOnly: 'Ұзарту туралы шешімді әкімдік қызметкері немесе инспектор қабылдайды.',
};

const textFor = (lang) => (lang === 'kk' ? KK : RU);
const fill = (template, values) =>
  template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''));

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const TASK_ACTION = new RegExp(`^wt:(take|done|more|card):(${UUID})$`);
const HOURS_ACTION = new RegExp(`^wh:(\\d{1,2}):(${UUID})$`);
const DECISION = new RegExp(`^we:([yn]):(${UUID})$`);
const CANCEL = 'wx:cancel';
const EXTENSION_HOURS = [2, 6, 24];
const DEFAULT_ZONE = 'Asia/Almaty';

const CLEARED = { carrier_step: null, carrier_task_id: null, extension_hours: null };

export function isCarrierCallback(data) {
  return (
    typeof data === 'string' &&
    (TASK_ACTION.test(data) || HOURS_ACTION.test(data) || DECISION.test(data) || data === CANCEL)
  );
}

export function formatDue(iso, zone = DEFAULT_ZONE) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(iso))
    .replace(',', '');
}

/** The same buttons the database puts under task messages. */
export function taskKeyboard(task, site, lang) {
  const TEXT = textFor(lang);
  return {
    inline_keyboard: [
      [
        { text: TEXT.take, callback_data: `wt:take:${task.id}` },
        { text: TEXT.done, callback_data: `wt:done:${task.id}` },
      ],
      [
        { text: TEXT.route, url: buildRouteUrl(site) },
        { text: TEXT.more, callback_data: `wt:more:${task.id}` },
      ],
    ],
  };
}

function cancelKeyboard(lang) {
  return { inline_keyboard: [[{ text: menuLabels(lang).cancel, callback_data: CANCEL }]] };
}

/**
 * Who is pressing, and may they touch this task at all. Returns null after
 * telling the person why not.
 */
async function carrierContext(chatId, taskId, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const userId = await store.chatUser(chatId);
  if (!userId) {
    await tg.sendMessage(chatId, TEXT.notLinked);
    return null;
  }
  const found = taskId ? await store.taskForUser(taskId, userId) : null;
  if (!found) {
    await tg.sendMessage(chatId, TEXT.notFound);
    return null;
  }
  if (found.role !== 'carrier') {
    await tg.sendMessage(chatId, TEXT.carrierOnly);
    return null;
  }
  if (found.task.status !== 'open') {
    await tg.sendMessage(chatId, TEXT.notOpen);
    return null;
  }
  if (found.task.assignee_id && found.task.assignee_id !== userId) {
    await tg.sendMessage(chatId, TEXT.notYours);
    return null;
  }
  return { userId, ...found };
}

/** /tasks: what is open for this carrier, soonest deadline first. */
export async function listCarrierTasks(chatId, { tg, store, lang, now = Date.now }) {
  const TEXT = textFor(lang);
  const userId = await store.chatUser(chatId);
  if (!userId) {
    await tg.sendMessage(chatId, TEXT.notLinked);
    return;
  }
  const { tasks, zone } = await store.listCarrierTasks(userId);
  if (tasks.length === 0) {
    await tg.sendMessage(chatId, TEXT.noTasks, { reply_markup: mainMenu(lang) });
    return;
  }

  const lines = tasks.map((task) => {
    const site = task.waste_sites;
    const marks = [
      fill(TEXT.due, { due: formatDue(task.due_at, zone) }),
      Date.parse(task.due_at) < now() ? TEXT.overdue : null,
      task.assignee_id ? null : TEXT.unassigned,
    ].filter(Boolean);
    return `• ${site.code}, ${site.address}: ${marks.join(', ')}`;
  });
  const route = orderRoute(tasks.map((task) => task.waste_sites));

  await tg.sendMessage(chatId, [fill(TEXT.tasksTitle, { n: tasks.length }), ...lines].join('\n'), {
    reply_markup: {
      inline_keyboard: [
        ...tasks.map((task) => [
          {
            text: `${task.waste_sites.code} · ${task.waste_sites.address}`.slice(0, 60),
            callback_data: `wt:card:${task.id}`,
          },
        ]),
        ...(route.length > 0 ? [[{ text: TEXT.dayRoute, url: buildDayRouteUrl(route) }]] : []),
      ],
    },
  });
}

async function decide(query, approve, requestId, { tg, store, lang }) {
  const TEXT = textFor(lang);
  const chatId = query.message.chat.id;
  const userId = await store.chatUser(chatId);
  if (!userId) {
    await tg.sendMessage(chatId, TEXT.notLinked);
    return;
  }
  const { data, error } = await store.decideExtension(requestId, approve, userId);
  if (error) {
    await tg.sendMessage(chatId, TEXT.staffOnly);
    return;
  }
  if (query.message.message_id) {
    await tg.clearButtons(chatId, query.message.message_id).catch(() => {});
  }
  if (!data?.decided) {
    await tg.sendMessage(chatId, TEXT.alreadyDecided);
    return;
  }
  await tg.sendMessage(
    chatId,
    approve ? fill(TEXT.approved, { due: formatDue(data.due_at) }) : TEXT.refused,
  );
}

export async function handleCarrierCallback(query, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  const chatId = query.message?.chat?.id;
  await tg.answerCallback(query.id);
  if (!chatId) return;

  if (query.data === CANCEL) {
    await cancelCarrierStep(chatId, deps);
    return;
  }

  const decision = DECISION.exec(query.data);
  if (decision) {
    await decide(query, decision[1] === 'y', decision[2], deps);
    return;
  }

  const hours = HOURS_ACTION.exec(query.data);
  if (hours) {
    const value = Number(hours[1]);
    if (!EXTENSION_HOURS.includes(value)) return;
    const context = await carrierContext(chatId, hours[2], deps);
    if (!context) return;
    await store.saveSession(chatId, {
      carrier_step: 'extension_reason',
      carrier_task_id: context.task.id,
      extension_hours: value,
    });
    await tg.sendMessage(chatId, TEXT.askReason, { reply_markup: cancelKeyboard(lang) });
    return;
  }

  const [, action, taskId] = TASK_ACTION.exec(query.data);
  const context = await carrierContext(chatId, taskId, deps);
  if (!context) return;
  const { task, site, zone, userId } = context;

  if (action === 'card') {
    await tg.sendMessage(
      chatId,
      fill(TEXT.taskCard, {
        code: site.code,
        address: site.address,
        due: formatDue(task.due_at, zone),
      }),
      { reply_markup: taskKeyboard(task, site, lang) },
    );
    return;
  }

  if (action === 'take') {
    const { data, error } = await store.takeTask(task.id, userId);
    if (error) {
      await tg.sendMessage(chatId, error);
      return;
    }
    const due = formatDue(data?.due_at ?? task.due_at, zone);
    await tg.sendMessage(chatId, fill(data?.already ? TEXT.alreadyTaken : TEXT.taken, { due }));
    return;
  }

  if (action === 'done') {
    await store.saveSession(chatId, {
      ...CLEARED,
      carrier_step: 'after_photo',
      carrier_task_id: task.id,
    });
    await tg.sendMessage(chatId, TEXT.askPhoto, { reply_markup: cancelKeyboard(lang) });
    return;
  }

  // "more": ask how many hours first, then the reason.
  await tg.sendMessage(chatId, TEXT.askHours, {
    reply_markup: {
      inline_keyboard: [
        EXTENSION_HOURS.map((n) => ({
          text: fill(TEXT.hours, { n }),
          callback_data: `wh:${n}:${task.id}`,
        })),
        [{ text: menuLabels(lang).cancel, callback_data: CANCEL }],
      ],
    },
  });
}

/** A message while the bot waits for a carrier's photo or reason. */
export async function handleCarrierMessage(message, session, fileId, deps) {
  const { tg, store, lang } = deps;
  const TEXT = textFor(lang);
  const chatId = message.chat.id;

  const context = await carrierContext(chatId, session.carrier_task_id, deps);
  if (!context) {
    await store.saveSession(chatId, CLEARED);
    return;
  }

  if (session.carrier_step === 'after_photo') {
    if (!fileId) {
      await tg.sendMessage(chatId, TEXT.needPhoto, { reply_markup: cancelKeyboard(lang) });
      return;
    }
    const { bytes, contentType } = await tg.downloadFile(fileId);
    const photoUrl = await store.uploadPhoto(bytes, contentType);
    const { error } = await store.closeTask(context.task.id, context.role, photoUrl);
    await store.saveSession(chatId, CLEARED);
    await tg.sendMessage(chatId, error ?? TEXT.photoSaved, { reply_markup: mainMenu(lang) });
    return;
  }

  const reason = message.text?.trim();
  if (!reason || reason.length < 3 || reason.startsWith('/')) {
    await tg.sendMessage(chatId, TEXT.needReason, { reply_markup: cancelKeyboard(lang) });
    return;
  }
  const { error } = await store.requestExtension(
    context.task.id,
    context.userId,
    session.extension_hours,
    reason.slice(0, 500),
  );
  await store.saveSession(chatId, CLEARED);
  await tg.sendMessage(chatId, error ?? TEXT.requested, { reply_markup: mainMenu(lang) });
}

export async function cancelCarrierStep(chatId, { tg, store, lang }) {
  await store.saveSession(chatId, CLEARED);
  await tg.sendMessage(chatId, textFor(lang).cancelled, { reply_markup: mainMenu(lang) });
}
