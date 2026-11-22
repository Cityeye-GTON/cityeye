'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ChevronDown } from 'lucide-react';
import { instructWasteTask } from '../../lib/client/api';
import { useI18n } from '../../lib/i18n/useI18n';
import { InstructionForm } from '../voice/InstructionForm';
import { FoldSection } from '../ui/Fold';

const MS_PER_HOUR = 3_600_000;
const SOON_HOURS = 6;

const TEXT = {
  ru: {
    boardTitle: 'Контроль сроков',
    boardNote: 'Что требует внимания сейчас. Откройте задачу, чтобы дать поручение.',
    overdue: 'Срок прошёл',
    review: 'Ждут проверки фото',
    soon: 'Срок в ближайшие 6 часов',
    none: 'Нет',
    allClear: 'Сейчас всё в срок.',
    dueAgo: 'просрочено на {n}',
    dueIn: 'осталось {n}',
    hours: '{n} ч',
    days: '{n} дн',
    formLabel: 'Поручение перевозчику',
    waiting: 'фото загружено, ждёт инспектора',
    note: 'Поручение:',
    hint: 'Поручение увидят перевозчик и инспектор: в Telegram и в карточке задачи.',
    chartTitle: 'По дням',
    chartNote: 'Переполнения, о которых сообщили, и задачи, закрытые с фото после уборки.',
  },
  kk: {
    boardTitle: 'Мерзім бақылауы',
    boardNote: 'Қазір назар аударуды қажет ететіндер. Тапсырма беру үшін тапсырманы ашыңыз.',
    overdue: 'Мерзімі өтті',
    review: 'Фото тексеруді күтуде',
    soon: 'Мерзімі 6 сағат ішінде',
    none: 'Жоқ',
    allClear: 'Қазір бәрі мерзімінде.',
    dueAgo: '{n} кешікті',
    dueIn: '{n} қалды',
    hours: '{n} сағ',
    days: '{n} күн',
    formLabel: 'Тасымалдаушыға тапсырма',
    waiting: 'фото жүктелді, инспекторды күтуде',
    note: 'Тапсырма:',
    hint: 'Тапсырманы тасымалдаушы мен инспектор көреді: Telegram-да және тапсырма карточкасында.',
    chartTitle: 'Күндер бойынша',
    chartNote: 'Хабарланған толып кетулер және тазалаудан кейінгі фотомен жабылған тапсырмалар.',
  },
};

function boardText(lang, key, params) {
  const template = TEXT[lang]?.[key] ?? TEXT.ru[key];
  return params ? template.replace(/\{(\w+)\}/g, (_, name) => String(params[name])) : template;
}

function BoardItem({ task, site, detail, tone, roleId, onDone }) {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-city-border first:border-t-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex min-h-12 w-full items-center gap-3 py-2 text-left"
      >
        <span className="w-14 shrink-0 text-[13px] font-semibold text-city-text">{site?.code}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-city-text">{site?.address}</span>
          <span className={`block text-[12px] ${tone}`}>{detail}</span>
        </span>
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`shrink-0 text-city-muted transition-transform ${open ? '' : '-rotate-90'}`}
        />
      </button>
      {open && (
        <div className="pb-3 sm:pl-[68px]">
          {task.leader_note && (
            <p className="text-[13px] text-city-text">
              <span className="font-semibold">{boardText(lang, 'note')}</span> {task.leader_note}
            </p>
          )}
          <InstructionForm
            problem={task}
            roleId={roleId}
            onDone={onDone}
            active={task.status !== 'done'}
            hint={boardText(lang, 'hint')}
            label={boardText(lang, 'formLabel')}
            send={(note, dueAt) => instructWasteTask(task.id, note, dueAt, roleId)}
          />
        </div>
      )}
    </li>
  );
}

function BoardGroup({ title, items, sites, roleId, onDone }) {
  const { lang } = useI18n();
  return (
    <div className="rounded-lg border border-city-border p-3">
      <h3 className="flex items-center justify-between text-[13px] font-semibold text-city-text">
        {title}
        <span className="tabular-nums text-city-muted">{items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="mt-1 text-[13px] text-city-muted">{boardText(lang, 'none')}</p>
      ) : (
        <ul className="mt-1">
          {items.map(({ task, detail, tone }) => (
            <BoardItem
              key={task.id}
              task={task}
              site={sites.get(task.site_id)}
              detail={detail}
              tone={tone}
              roleId={roleId}
              onDone={onDone}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The deadline board for the leadership and the akimat: overdue tasks, photos
 * waiting for a check, and deadlines in the next hours. Each opens to an
 * instruction; closing a task stays with the carrier and the inspector.
 */
export function ControlBoard({ data, roleId, onDone }) {
  const { lang } = useI18n();
  const [now] = useState(() => Date.now());
  const sites = useMemo(() => new Map((data?.sites ?? []).map((site) => [site.id, site])), [data]);

  const groups = useMemo(() => {
    const overdue = [];
    const review = [];
    const soon = [];
    for (const task of data?.tasks ?? []) {
      const due = Date.parse(task.due_at);
      const hours = Math.max(1, Math.round(Math.abs(due - now) / MS_PER_HOUR));
      // Past two days, hours stop being readable; count days instead.
      const span =
        hours >= 48
          ? boardText(lang, 'days', { n: Math.round(hours / 24) })
          : boardText(lang, 'hours', { n: hours });
      if (task.status === 'needs_review') {
        review.push({ task, due, detail: boardText(lang, 'waiting'), tone: 'text-amber-800' });
      } else if (task.status === 'open' && due < now) {
        overdue.push({
          task,
          due,
          detail: boardText(lang, 'dueAgo', { n: span }),
          tone: 'text-rose-700',
        });
      } else if (task.status === 'open' && due - now <= SOON_HOURS * MS_PER_HOUR) {
        soon.push({
          task,
          due,
          detail: boardText(lang, 'dueIn', { n: span }),
          tone: 'text-city-muted',
        });
      }
    }
    const byDue = (a, b) => a.due - b.due;
    return { overdue: overdue.sort(byDue), review: review.sort(byDue), soon: soon.sort(byDue) };
  }, [data, now, lang]);

  const empty = groups.overdue.length + groups.review.length + groups.soon.length === 0;
  const group = (key) => (
    <BoardGroup
      title={boardText(lang, key)}
      items={groups[key]}
      sites={sites}
      roleId={roleId}
      onDone={onDone}
    />
  );

  return (
    <FoldSection
      title={boardText(lang, 'boardTitle')}
      subtitle={boardText(lang, 'boardNote')}
      storageKey="waste-board"
    >
      {empty ? (
        <p className="mt-2 text-[14px] text-emerald-700">{boardText(lang, 'allClear')}</p>
      ) : (
        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          {group('overdue')}
          {group('review')}
          {group('soon')}
        </div>
      )}
    </FoldSection>
  );
}

const WasteDailyChart = dynamic(() => import('./WasteDailyChart'), {
  ssr: false,
  loading: () => <div className="mt-3 h-[240px] animate-pulse rounded-lg bg-city-surface2" />,
});

export function DailyChart({ daily }) {
  const { lang } = useI18n();
  if (!daily?.length) return null;
  return (
    <FoldSection
      title={boardText(lang, 'chartTitle')}
      subtitle={boardText(lang, 'chartNote')}
      storageKey="waste-daily"
    >
      <WasteDailyChart daily={daily} />
    </FoldSection>
  );
}
