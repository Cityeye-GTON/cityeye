'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCityEye } from './CityEyeProvider';
import { buildDemoUser, DEMO_AUTH_ENABLED } from '../../lib/client/demoAuth';
import { LogIn } from 'lucide-react';
import { DemoRoleSelect, HeaderLogo, HeaderNavLink } from '../ui/HeaderParts';
import { IS_PUBLIC_SITE, staffSignInUrl } from '../../lib/site';
import { useTerritory } from '../../lib/client/territory';

const DEMO_ROLES = [
  { id: 'citizen', label: 'Житель', href: '/map' },
  { id: 'government', label: 'Акимат', href: '/gov' },
  { id: 'business', label: 'Подрядчик', href: '/contractor' },
];

const NAV_ITEMS = [
  { href: '/map', label: 'Карта' },
  { href: '/feed', label: 'Лента' },
  { href: '/report', label: 'Обращение' },
  { href: '/gov', label: 'Панель акимата', managed: 'government' },
  { href: '/contractor', label: 'Подрядчик', managed: 'business' },
];

export function AppNavbar({ floating = false }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout, switchDemoRole } = useCityEye();
  const showDemoRoles = DEMO_AUTH_ENABLED && (!user || user.demo) && !IS_PUBLIC_SITE;
  const { slug, territory, territories, setTerritory } = useTerritory();

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (!item.managed) return true;
    if (IS_PUBLIC_SITE) return false;
    return user?.role === item.managed && user?.status === 'active';
  });

  return (
    <header
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 bg-white px-3 py-2.5 sm:px-5 ${
        floating
          ? 'absolute inset-x-2 top-2 z-30 rounded-card border border-city-border shadow-matte sm:inset-x-4 sm:top-4'
          : 'border-b border-city-border'
      }`}
    >
      <HeaderLogo />
      {IS_PUBLIC_SITE ? (
        <label className="flex min-w-0 items-center">
          <span className="sr-only">Территория</span>
          <select
            value={slug}
            onChange={(event) => setTerritory(event.target.value)}
            className="!w-auto min-w-0 rounded-md border border-city-border bg-white px-2 py-1.5 text-[13px] font-medium text-city-text"
          >
            {territories.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.region}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="hidden text-[13px] text-city-muted sm:inline">
          Городские обращения · Алматы
        </span>
      )}

      <nav
        aria-label="Разделы"
        className="order-last flex w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] sm:order-none sm:w-auto"
      >
        {visibleItems.map((item) => (
          <HeaderNavLink key={item.href} href={item.href} active={pathname === item.href}>
            {item.label}
          </HeaderNavLink>
        ))}
      </nav>

      {IS_PUBLIC_SITE ? (
        <a
          href={staffSignInUrl(territory?.slug ?? slug)}
          aria-label="Вход для сотрудников"
          className="ml-auto flex min-h-10 items-center gap-1.5 rounded-md border border-city-border bg-white px-3 text-[13px] font-medium text-city-text hover:border-gov-600"
        >
          <LogIn size={15} aria-hidden="true" />
          <span className="hidden sm:inline">Вход для сотрудников</span>
        </a>
      ) : showDemoRoles ? (
        <DemoRoleSelect
          value={user?.role ?? 'citizen'}
          roles={DEMO_ROLES}
          onChange={(roleId) => {
            switchDemoRole(buildDemoUser(roleId));
            router.push(DEMO_ROLES.find((item) => item.id === roleId).href);
          }}
        />
      ) : user ? (
        <div className="ml-auto flex items-center gap-2.5">
          <span className="hidden text-[13px] font-medium text-city-text sm:inline">
            {user.name || user.full_name || user.email}
          </span>
          <button
            type="button"
            onClick={logout}
            className="min-h-9 rounded-lg border border-city-border bg-white px-3 py-1.5 text-[13px] text-city-text hover:border-city-border-hover"
          >
            Выйти
          </button>
        </div>
      ) : (
        <HeaderNavLink href="/auth/sign-in">Войти</HeaderNavLink>
      )}
    </header>
  );
}
