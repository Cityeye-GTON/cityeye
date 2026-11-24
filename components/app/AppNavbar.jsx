'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useCityEye } from './CityEyeProvider';
import { buildDemoUser, DEMO_AUTH_ENABLED } from '../../lib/client/demoAuth';
import { LogIn } from 'lucide-react';
import { DemoRoleSelect, HeaderLogo, HeaderNavLink } from '../ui/HeaderParts';
import { IS_PUBLIC_SITE, staffSignInUrl } from '../../lib/site';
import { useTerritory } from '../../lib/client/territory';
import { LocationPicker } from './LocationPicker';

const DEMO_ROLES = [
  { id: 'citizen', label: 'Житель', href: '/map' },
  { id: 'government', label: 'Акимат', href: '/gov' },
  { id: 'business', label: 'Подрядчик', href: '/contractor' },
];

// The residents' «Сообщить» is not here: it is its own blue button, always in sight.
const NAV_ITEMS = [
  { href: '/', label: 'Главная', publicOnly: true },
  { href: '/map', label: 'Карта' },
  { href: '/feed', label: 'Лента' },
  { href: '/report', label: 'Обращение', staffOnly: true },
  { href: '/my', label: 'Мои обращения', publicOnly: true },
  { href: '/about', label: 'О проекте', publicOnly: true },
  { href: '/gov', label: 'Панель акимата', managed: 'government' },
  { href: '/contractor', label: 'Подрядчик', managed: 'business' },
];

/** `floating`: a card over the map (the map page places it); otherwise a page's top bar. */
export function AppNavbar({ floating = false }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout, switchDemoRole } = useCityEye();
  const showDemoRoles = DEMO_AUTH_ENABLED && (!user || user.demo) && !IS_PUBLIC_SITE;
  const { slug, territory, territories, setTerritory } = useTerritory();

  const navRef = useRef(null);
  // On a phone the menu scrolls: bring the current page's tab into sight.
  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [pathname]);

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (item.publicOnly) return IS_PUBLIC_SITE;
    if (item.staffOnly) return !IS_PUBLIC_SITE;
    if (!item.managed) return true;
    if (IS_PUBLIC_SITE) return false;
    return user?.role === item.managed && user?.status === 'active';
  });

  return (
    <header
      className={`flex flex-wrap items-center gap-x-2 gap-y-2 bg-white px-3 py-2.5 sm:gap-x-4 sm:px-5 ${
        floating
          ? 'rounded-[16px] border border-city-border shadow-[0_8px_28px_rgba(15,23,42,0.1)]'
          : 'border-b border-city-border'
      }`}
    >
      <HeaderLogo />
      {IS_PUBLIC_SITE ? (
        // Takes what is left of the first row on a phone, so the row never wraps.
        <div className="min-w-0 flex-1 sm:flex-none">
          <LocationPicker />
        </div>
      ) : (
        <span className="hidden text-[13px] text-city-muted sm:inline">
          Городские обращения · Алматы
        </span>
      )}

      <nav
        ref={navRef}
        aria-label="Разделы"
        className="order-last flex w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] after:block after:h-px after:w-4 after:shrink-0 after:content-[''] sm:order-none sm:w-auto sm:after:hidden"
      >
        {/* The spacer after the last item keeps «Мои обращения» clear of the edge when it scrolls. */}
        {visibleItems.map((item) => (
          <HeaderNavLink key={item.href} href={item.href} active={pathname === item.href}>
            {item.label}
          </HeaderNavLink>
        ))}
      </nav>

      {IS_PUBLIC_SITE ? (
        <div className="flex shrink-0 items-center gap-2 sm:ml-auto">
          <Link
            href="/report"
            prefetch={false}
            aria-current={pathname === '/report' ? 'page' : undefined}
            className="flex min-h-10 items-center rounded-[10px] bg-gov-600 px-3 text-[14px] sm:px-4 font-semibold text-white hover:bg-gov-700"
          >
            Сообщить
          </Link>
          <a
            href={staffSignInUrl(territory?.slug ?? slug)}
            aria-label="Вход для сотрудников"
            title="Вход для сотрудников"
            className="flex min-h-10 items-center gap-1.5 rounded-[10px] border border-city-border bg-white px-3 text-[13px] font-medium text-city-text hover:border-gov-600"
          >
            <LogIn size={15} aria-hidden="true" />
            <span className="hidden xl:inline">Вход для сотрудников</span>
          </a>
        </div>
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
