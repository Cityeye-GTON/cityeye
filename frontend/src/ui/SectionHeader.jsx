export function SectionHeader({ title, subtitle, actions, className = '' }) {
  return (
    <div className={`mb-4 flex flex-wrap items-end justify-between gap-3 ${className}`}>
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight text-city-text">
          <span className="inline-block h-4 w-1 rounded-full bg-gov-gold" aria-hidden />
          {title}
        </h2>
        {subtitle ? <p className="mt-1 text-[13px] text-city-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
