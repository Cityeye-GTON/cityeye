const TONES = {
  // A white box with a thin border: lists, forms, anything on a white page.
  plain: 'border border-city-border bg-white',
  // A light grey box with no border: a block of related links or actions.
  muted: 'bg-city-surface2',
};

export function Card({ tone = 'plain', className = '', children, ...rest }) {
  return (
    <div className={`rounded-card ${TONES[tone] ?? TONES.plain} ${className}`} {...rest}>
      {children}
    </div>
  );
}
