import { normalizeSeverity, severityTone, statusTone, routeTone } from './tokens';

const SIZES = {
  sm: 'px-2 py-0.5 text-[10px]',
  md: 'px-2.5 py-1 text-[11px]',
};

export function Badge({ tone, dot = true, size = 'md', className = '', children }) {
  const t = tone || { color: '#475569', bg: '#f8fafc', border: '#e2e8f0' };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-semibold ${SIZES[size]} ${className}`}
      style={{ color: t.color, background: t.bg, borderColor: t.border }}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full" style={{ background: t.color }} /> : null}
      {children ?? t.label}
    </span>
  );
}

export function SeverityBadge({ value, size = 'md' }) {
  const tone = severityTone(value);
  return (
    <Badge tone={tone} size={size}>
      {tone.label}
    </Badge>
  );
}

export function StatusBadge({ value, size = 'md' }) {
  const tone = statusTone(value);
  return (
    <Badge tone={tone} size={size}>
      {tone.label}
    </Badge>
  );
}

export function RouteBadge({ value, size = 'md' }) {
  const tone = routeTone(value);
  return (
    <Badge tone={tone} size={size}>
      {tone.label}
    </Badge>
  );
}

export { normalizeSeverity, severityTone, statusTone, routeTone };
