/**
 * Short written note for the housing department, built from the summary.
 * A language model may phrase it; the numbers always come from here, and a
 * draft with a number the summary doesn't contain is thrown away.
 */

const MAX_SITES = 3;
const MAX_TEXT = 1500;

/** The facts the note may state, in the language of the summary. */
export function buildBriefingFacts(summary, { days, directionName = '' } = {}) {
  const kpis = (summary?.kpis ?? []).map((kpi) => ({
    id: kpi.id,
    label: kpi.label,
    value: kpi.value,
    unit: kpi.unit,
    detail: kpi.detail,
    target: kpi.target,
    met: kpi.met,
  }));
  const sites = (summary?.sites ?? [])
    .filter((site) => site.overflows > 0)
    .slice(0, MAX_SITES)
    .map((site) => ({
      code: site.code,
      address: site.address,
      overflows: site.overflows,
      tasks: site.tasks,
    }));
  const overflows = (summary?.sites ?? []).reduce((sum, site) => sum + (site.overflows || 0), 0);
  return { days, directionName, kpis, sites, overflows };
}

const TEXT = {
  ru: {
    head: (f) => `Справка${f.directionName ? ` · ${f.directionName}` : ''} за ${f.days} дн.`,
    kpi: (k) =>
      k.value === null
        ? `${k.label}: нет данных.`
        : `${k.label}: ${k.value}${k.unit} (${k.target}) — ${k.met ? 'цель выполнена' : 'цель не выполнена'}.`,
    overflows: (n) => `Отметок «переполнено» за период: ${n}.`,
    sites: (list) => `Чаще всего переполнялись: ${list}.`,
    site: (s) => `${s.code}, ${s.address} (${s.overflows})`,
    quiet: 'Переполненных площадок за период не отмечено.',
  },
  kk: {
    head: (f) => `Анықтама${f.directionName ? ` · ${f.directionName}` : ''}, ${f.days} күн.`,
    kpi: (k) =>
      k.value === null
        ? `${k.label}: дерек жоқ.`
        : `${k.label}: ${k.value}${k.unit} (${k.target}) — ${k.met ? 'мақсат орындалды' : 'мақсат орындалмады'}.`,
    overflows: (n) => `Кезеңдегі «толы» белгілері: ${n}.`,
    sites: (list) => `Жиі толған алаңдар: ${list}.`,
    site: (s) => `${s.code}, ${s.address} (${s.overflows})`,
    quiet: 'Кезеңде толы алаңдар белгіленбеді.',
  },
};

/** The note without a model: every sentence is a fact from the summary. */
export function briefingFallback(facts, lang = 'ru') {
  const t = TEXT[lang] ?? TEXT.ru;
  const lines = [t.head(facts), ...facts.kpis.map(t.kpi)];
  if (facts.sites.length > 0) {
    lines.push(t.overflows(facts.overflows), t.sites(facts.sites.map(t.site).join('; ')));
  } else {
    lines.push(t.quiet);
  }
  return lines.join('\n');
}

const INSTRUCTIONS = {
  ru:
    'Ты помогаешь сотруднику отдела ЖКХ написать короткую служебную справку для руководства. ' +
    'Используй только факты из JSON ниже: не придумывай цифр, причин и выводов, которых там нет. ' +
    'Пиши по-русски, спокойным деловым тоном, 4–6 предложений одним абзацем, без списков, ' +
    'заголовков и markdown. Не используй слова «ИИ», «нарушение», «виновен». ' +
    'Если цель не выполнена — так и напиши, без оценок. Ответь только текстом справки.',
  kk:
    'Сен ТКШ бөлімінің қызметкеріне басшылыққа арналған қысқа қызметтік анықтама жазуға көмектесесің. ' +
    'Тек төмендегі JSON-дағы деректерді қолдан: онда жоқ сандарды, себептерді ойдан қоспа. ' +
    'Қазақ тілінде, байсалды іскерлік стильде, 4–6 сөйлем, бір азат жол, тізімсіз, тақырыпсыз, ' +
    'markdown-сыз жаз. «ЖИ», «бұзушылық», «кінәлі» сөздерін қолданба. Тек анықтама мәтінін жаз.',
};

/** Chat messages for the model. Only aggregate numbers, no personal data. */
export function buildBriefingMessages(facts, lang = 'ru') {
  return [
    { role: 'system', content: INSTRUCTIONS[lang] ?? INSTRUCTIONS.ru },
    { role: 'user', content: JSON.stringify(facts) },
  ];
}

function numbersIn(text) {
  return (String(text).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => Number(n.replace(',', '.')));
}

/**
 * True when every number in the draft also appears in the facts. Site codes
 * are removed first, so «S-0013» doesn't count as the number 13.
 */
export function numbersAreGrounded(text, facts) {
  const allowed = new Set();
  const add = (value) => numbersIn(value).forEach((n) => allowed.add(n));
  add(facts.days);
  add(facts.overflows);
  for (const kpi of facts.kpis) {
    add(kpi.value ?? '');
    add(kpi.detail ?? '');
    add(kpi.target ?? '');
  }
  for (const site of facts.sites) {
    add(site.overflows);
    add(site.tasks);
    add(site.address ?? '');
  }
  let rest = String(text);
  for (const site of facts.sites) rest = rest.split(site.code).join(' ');
  return numbersIn(rest).every((n) => allowed.has(n));
}

const FORBIDDEN =
  /(^|[^а-яёәіңғүұқөһ])(ИИ|ЖИ)([^а-яёәіңғүұқөһ]|$)|нарушен|виновен|кінәлі|бұзушылық/i;

/** The model's draft if it is safe to show, otherwise null. */
export function acceptDraft(text, facts) {
  const clean = String(text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/[*#`]/g, '')
    .trim();
  if (clean.length < 40 || clean.length > MAX_TEXT) return null;
  if (FORBIDDEN.test(clean)) return null;
  if (!numbersAreGrounded(clean, facts)) return null;
  return clean;
}
