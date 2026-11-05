'use client';

import Link from 'next/link';
import { useI18n } from '../../lib/i18n/useI18n';

/** The parts every header shares, so all screens read as one product. */
export function HeaderLogo() {
  return (
    <Link href="/" className="shrink-0 text-[15px] font-bold tracking-[-0.3px] text-city-text">
      CityEye
    </Link>
  );
}

export function HeaderNavLink({ href, active, onClick, children }) {
  return (
    <Link
      href={href}
      prefetch={false}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] transition ${
        active
          ? 'bg-gov-600 text-white'
          : 'text-city-muted hover:bg-city-surface2 hover:text-city-text'
      }`}
    >
      {children}
    </Link>
  );
}

export function DemoRoleSelect({ value, onChange, roles }) {
  const { t, localized } = useI18n();

  return (
    <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] text-city-muted sm:ml-auto">
      <span className="sr-only sm:not-sr-only">{t('direction.demoRole')}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="!w-auto rounded-lg border border-city-border bg-white px-2 py-1.5 text-[13px] text-city-text"
      >
        {roles.map((role) => (
          <option key={role.id} value={role.id}>
            {localized(role)}
          </option>
        ))}
      </select>
    </label>
  );
}
