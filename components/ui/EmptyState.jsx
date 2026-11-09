import { Inbox } from 'lucide-react';

export function EmptyState({ icon: Icon = Inbox, title, hint, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-card bg-city-surface2 px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-white text-city-subtle">
        <Icon size={22} />
      </span>
      <div className="text-[15px] font-semibold text-city-text">{title}</div>
      {hint ? <div className="max-w-sm text-[14px] text-city-muted">{hint}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
