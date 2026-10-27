export function PillTabs({ tabs, active, onChange, className = '' }) {
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {tabs.map(tab => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange?.(tab.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition ${
              isActive
                ? 'border-gov-600 bg-gov-600 text-white shadow-matte'
                : 'border-city-border bg-white text-city-muted hover:border-city-border-hover hover:text-city-text'
            }`}
          >
            {tab.icon ? <tab.icon size={14} /> : null}
            {tab.label}
            {typeof tab.count === 'number' ? (
              <span
                className={`rounded-full px-1.5 py-px text-[10px] font-bold ${
                  isActive ? 'bg-white/20 text-white' : 'bg-city-surface2 text-city-muted'
                }`}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
