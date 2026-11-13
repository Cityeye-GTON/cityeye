'use client';

import Link from 'next/link';
import { useI18n } from '../../lib/i18n/useI18n';
import { SITE_HOME } from '../../lib/site';

/** The parts every header shares, so all screens read as one product. */
export function HeaderLogo() {
  return (
    <Link
      href={SITE_HOME}
      aria-label="CityEye"
      className="flex shrink-0 items-center gap-2 text-[16px] font-semibold text-city-text"
    >
      <span
        aria-hidden="true"
        className="flex h-7 w-7 items-center justify-center rounded-lg bg-gov-600 text-[12px] font-bold text-white"
      >
        CE
      </span>
      <span className="hidden sm:inline">CityEye</span>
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
      className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-[14px] transition ${
        active
          ? 'border-gov-600 font-semibold text-gov-700'
          : 'border-transparent text-city-muted hover:border-city-border-hover hover:text-city-text'
      }`}
    >
      {children}
    </Link>
  );
}

export function DemoRoleSelect({ value, onChange, roles }) {
  const { t, localized } = useI18n();

  return (
    <label className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] text-city-muted">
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
