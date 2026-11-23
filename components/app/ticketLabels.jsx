export const STAGE_LABELS = {
  received: 'Принято',
  grouped: 'Объединено в проблему',
  assigned: 'Передано службе',
  in_progress: 'В работе',
  resolved: 'Решено',
  closed: 'Закрыто без работ',
  reopened: 'Возвращено в работу',
};

export const KIND_LABELS = {
  voice_appeal: 'Голос района',
  waste_report: 'Мусорная площадка',
};

export const STAGE_TONES = {
  received: 'bg-gov-50 text-gov-700 border-gov-100',
  grouped: 'bg-gov-50 text-gov-700 border-gov-100',
  assigned: 'bg-gov-50 text-gov-700 border-gov-100',
  in_progress: 'bg-amber-50 text-amber-900 border-amber-200',
  resolved: 'bg-green-50 text-green-800 border-green-200',
  closed: 'bg-slate-100 text-slate-700 border-slate-200',
  reopened: 'bg-amber-50 text-amber-900 border-amber-200',
};

export function stageLabel(stage) {
  return STAGE_LABELS[stage] ?? stage;
}

export function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function StagePill({ stage }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-[13px] font-medium ${
        STAGE_TONES[stage] ?? STAGE_TONES.received
      }`}
    >
      {stageLabel(stage)}
    </span>
  );
}
