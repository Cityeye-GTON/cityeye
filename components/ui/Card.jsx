export function Card({ className = '', children, ...rest }) {
  return (
    <div
      className={`rounded-card border border-city-border bg-white shadow-matte ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
