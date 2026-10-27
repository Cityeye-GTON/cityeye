import { Card } from './Card';

export function StatCard({ label, value, sub, icon: Icon, tone = '#0b4ea2', className = '' }) {
  return (
    <Card className={`flex items-center gap-3.5 p-4 ${className}`}>
      {Icon ? (
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
          style={{ color: tone, background: `${tone}14`, border: `1px solid ${tone}2e` }}
        >
          <Icon size={20} />
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="text-[26px] font-extrabold leading-tight tracking-tight text-city-text">{value}</div>
        <div className="truncate text-xs font-medium text-city-muted">{label}</div>
        {sub ? (
          <div className="mt-0.5 text-[11px] font-semibold" style={{ color: tone }}>
            {sub}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
