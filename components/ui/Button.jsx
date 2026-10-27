import { LoaderCircle } from 'lucide-react';

const VARIANTS = {
  primary: 'bg-gov-600 text-white shadow-matte hover:bg-gov-700',
  secondary:
    'border border-city-border bg-white text-city-text hover:border-city-border-hover hover:bg-city-surface2',
  ghost: 'text-city-muted hover:bg-city-surface2 hover:text-city-text',
  danger: 'border border-red-200 bg-red-50 text-red-600 hover:bg-red-100',
  success: 'bg-emerald-600 text-white shadow-matte hover:bg-emerald-700',
};

const SIZES = {
  sm: 'h-8 px-3 text-xs rounded-lg',
  md: 'h-10 px-4 text-sm rounded-xl',
  lg: 'h-12 px-5 text-sm rounded-xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon: Icon,
  className = '',
  children,
  disabled,
  ...rest
}) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 font-semibold transition disabled:cursor-not-allowed ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? (
        <LoaderCircle size={16} className="animate-spin" />
      ) : Icon ? (
        <Icon size={16} />
      ) : null}
      {children}
    </button>
  );
}
