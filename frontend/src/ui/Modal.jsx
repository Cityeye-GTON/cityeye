import { X } from 'lucide-react';

export function Modal({ open, onClose, title, subtitle, children, footer, width = 560 }) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/45 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-h-[calc(100vh-3rem)] overflow-y-auto rounded-2xl border border-city-border bg-white shadow-matte-xl"
        style={{ maxWidth: width }}
        onClick={e => e.stopPropagation()}
      >
        {(title || onClose) && (
          <div className="flex items-start justify-between gap-4 border-b border-city-border px-5 py-4">
            <div>
              {title ? <h3 className="text-base font-bold tracking-tight text-city-text">{title}</h3> : null}
              {subtitle ? <p className="mt-0.5 text-[13px] text-city-muted">{subtitle}</p> : null}
            </div>
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-city-subtle hover:bg-city-surface2 hover:text-city-text"
                aria-label="Закрыть"
              >
                <X size={16} />
              </button>
            ) : null}
          </div>
        )}
        <div className="px-5 py-4">{children}</div>
        {footer ? <div className="border-t border-city-border px-5 py-4">{footer}</div> : null}
      </div>
    </div>
  );
}
