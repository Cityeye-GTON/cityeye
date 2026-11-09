import { ExternalLink, LoaderCircle } from 'lucide-react';

const VARIANTS = {
  primary: 'bg-gov-600 text-white hover:bg-gov-700',
  outline: 'border border-gov-600 bg-white text-gov-600 hover:bg-gov-50',
  secondary: 'border border-city-border-hover bg-white text-city-text hover:bg-city-surface2',
  ghost: 'text-city-muted hover:bg-city-surface2 hover:text-city-text',
  danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
  success: 'bg-emerald-700 text-white hover:bg-emerald-800',
};

const SIZES = {
  sm: 'min-h-9 px-3 text-[13px]',
  md: 'min-h-11 px-4 text-[14px]',
  lg: 'min-h-12 px-5 text-[15px]',
};

/**
 * The one button of the app. Give it `href` to make it a link; `external`
 * opens it in a new tab and shows the external-link mark.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon: Icon,
  href,
  external = false,
  className = '',
  children,
  disabled,
  ...rest
}) {
  const classes = `inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`;
  const lead = loading ? (
    <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
  ) : Icon ? (
    <Icon size={16} aria-hidden="true" />
  ) : null;

  if (href) {
    return (
      <a
        href={href}
        className={classes}
        {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
        {...rest}
      >
        {lead}
        {children}
        {external ? <ExternalLink size={14} aria-hidden="true" /> : null}
      </a>
    );
  }

  return (
    <button className={classes} disabled={disabled || loading} {...rest}>
      {lead}
      {children}
    </button>
  );
}
