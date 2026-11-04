'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCityEye } from './CityEyeProvider';
import { buildDemoUser, DEMO_AUTH_ENABLED } from '../../lib/client/demoAuth';

const DEMO_ROLES = [
  { role: 'citizen', label: 'Житель', href: '/map' },
  { role: 'government', label: 'Акимат', href: '/gov' },
  { role: 'business', label: 'Подрядчик', href: '/contractor' },
];

const NAV_ITEMS = [
  { href: '/map', label: 'Карта' },
  { href: '/feed', label: 'Лента' },
  { href: '/report', label: 'Обращение' },
  { href: '/gov', label: 'Панель управления', managed: 'government' },
  { href: '/contractor', label: 'Подрядчик', managed: 'business' },
];

function managedSubtitle(user) {
  if (user?.role === 'government') return 'Зам. акима Алматы';
  if (user?.role === 'business') return user.position ?? 'Подрядчик городской инфраструктуры';
  return null;
}

export function AppNavbar({ floating = false }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout, switchDemoRole } = useCityEye();
  const showDemoRoles = DEMO_AUTH_ENABLED && (!user || user.demo);

  const visibleItems = NAV_ITEMS.filter((item) => {
    if (!item.managed) return true;
    return user?.role === item.managed && user?.status === 'active';
  });

  return (
    <header
      className={
        floating
          ? 'glass-panel-matte absolute inset-x-2 top-2 z-30 flex h-14 items-center justify-between gap-2 px-3 sm:inset-x-4 sm:top-4 sm:h-[60px] sm:px-5'
          : 'glass-navbar flex items-center justify-between gap-2 px-3 sm:px-5'
      }
    >
      <Link href="/map" className="shrink-0 text-[15px] font-bold tracking-[-0.3px] text-city-text">
        CityEye
      </Link>

      <nav className="flex min-w-0 max-w-[62vw] items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-full bg-white/50 px-1 py-1 sm:max-w-none sm:gap-1.5 sm:px-1.5">
        {visibleItems.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`shrink-0 rounded-full px-2 py-1.5 text-[11px] transition sm:px-3 sm:text-[13px] ${
                active
                  ? 'bg-white text-city-text shadow-[0_2px_8px_rgba(23,32,51,0.09)]'
                  : 'bg-transparent text-city-muted hover:bg-white/60 hover:text-city-text'
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex shrink-0 items-center gap-2.5">
        {showDemoRoles ? (
          <label className="flex items-center gap-1.5 text-[11px] text-city-muted sm:text-[13px]">
            <span className="hidden sm:inline">Демо, роль:</span>
            <select
              aria-label="Роль в демо"
              value={user?.role ?? 'citizen'}
              onChange={(event) => {
                const next = DEMO_ROLES.find((item) => item.role === event.target.value);
                switchDemoRole(buildDemoUser(next.role));
                router.push(next.href);
              }}
              className="glass-button-secondary px-2 py-1.5 text-[11px] sm:text-[13px]"
            >
              {DEMO_ROLES.map((item) => (
                <option key={item.role} value={item.role}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : user ? (
          <>
            <div className="hidden text-right leading-[1.25] sm:block">
              <div className="text-[13px] font-semibold text-city-text">
                {user.name || user.full_name || user.email}
              </div>
              <div className="text-[11px] text-city-subtle">
                {managedSubtitle(user) || user.email}
              </div>
            </div>
            <button onClick={logout} className="glass-button-secondary px-3 py-1.5 text-[13px]">
              Выйти
            </button>
          </>
        ) : (
          <Link
            href="/auth/sign-in"
            className="glass-button-primary whitespace-nowrap px-2.5 py-2 text-[11px] sm:px-4 sm:text-[13px]"
          >
            <span className="sm:hidden">Войти</span>
            <span className="hidden sm:inline">Войти в кабинет</span>
          </Link>
        )}
      </div>
    </header>
  );
}
