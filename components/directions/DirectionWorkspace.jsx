'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertTriangle,
  BarChart3,
  ClipboardList,
  Gauge,
  LayoutDashboard,
  LogIn,
  LogOut,
  Map as MapIcon,
  MapPin,
  MessagesSquare,
  MonitorPlay,
  PieChart,
  ScrollText,
  Settings,
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { getMyDirectionRole } from '../../lib/client/api';
import { DEMO_AUTH_ENABLED } from '../../lib/client/demoAuth';
import { useI18n } from '../../lib/i18n/useI18n';
import { IS_PUBLIC_SITE, PUBLIC_SITE_URL, SITE_DIRECTION, SITE_HOME } from '../../lib/site';
import {
  canSeeAlerts,
  canSeeScreen,
  getDirectionModule,
  resolveDirectionRole,
  resolveDirectionScreen,
} from '../../lib/directions/modules';
import { useCityEye } from '../app/CityEyeProvider';
import { BottomTabs } from '../ui/BottomTabs';
import { DirectionNavProvider, useDirectionNav, useDirectionScreenState } from './DirectionNav';
import { DemoRoleSelect, HeaderLogo, HeaderNavLink } from '../ui/HeaderParts';
import { SideNav } from './SideNav';
import { LanguageSwitch } from '../ui/LanguageSwitch';
import { useDirections } from './useDirections';
import { useOverdueCount } from './useOverdueCount';
import { useTopicReviewCount } from '../voice/useTopicReviewCount';

const MODULE_WORKSPACES = {
  waste_sites: dynamic(() => import('../waste/WasteWorkspace'), {
    ssr: false,
    loading: () => <div className="flex-1 animate-pulse bg-city-surface2" />,
  }),
  district_voice: dynamic(() => import('../voice/VoiceWorkspace'), {
    ssr: false,
    loading: () => <div className="flex-1 animate-pulse bg-city-surface2" />,
  }),
};

const YandexMap = dynamic(() => import('../YandexMap'), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-city-surface2" />,
});

const SCREEN_ICONS = {
  today: LayoutDashboard,
  dashboard: Gauge,
  map: MapIcon,
  sites: MapPin,
  tasks: ClipboardList,
  summary: BarChart3,
  log: ScrollText,
  appeals: MessagesSquare,
  topics: PieChart,
  settings: Settings,
  situation: MonitorPlay,
};

// Height of the phone's bottom menu, shared with what sits above it.
const TABBAR_HEIGHT = '56px';

function screenHref(direction, screen) {
  return `/d/${direction.slug}/${screen.id}`;
}

function roleStorageKey(slug) {
  return `cityeye_direction_role:${slug}`;
}

function DirectionHeader({
  direction,
  directions,
  directionModule,
  screens,
  screen,
  demoRoleId,
  showDemoRoles,
  overdue,
  onRoleChange,
  account,
  withSideNav,
}) {
  // With the side menu on a computer, the name and the screens live there.
  const lgHidden = withSideNav ? 'lg:hidden' : '';
  const router = useRouter();
  const { t, localized } = useI18n();
  const { onLinkClick } = useDirectionNav();

  return (
    <header className="glass-bar sticky top-0 z-40 flex items-center gap-2 border-b border-city-border bg-white px-3 py-2 sm:static sm:flex-wrap sm:gap-x-4 sm:gap-y-0 sm:px-5 sm:pb-0 sm:pt-2.5 lg:sticky lg:min-h-16 lg:px-8 lg:py-3">
      <div className={lgHidden}>
        <HeaderLogo />
      </div>

      {/* One site per pilot: its direction is fixed, so there is nothing to switch. */}
      {SITE_DIRECTION ? (
        <span
          className={`min-w-0 flex-1 truncate text-[14px] font-semibold text-city-text sm:flex-none ${lgHidden}`}
        >
          {localized(direction, 'name')} · {localized(direction, 'region')}
        </span>
      ) : (
        <select
          aria-label={t('direction.label')}
          value={direction.slug}
          onChange={(event) => router.push(`/d/${event.target.value}`)}
          className="min-w-0 flex-1 rounded-lg border border-city-border-hover bg-white px-2.5 py-1.5 text-[14px] font-medium text-city-text sm:!w-auto sm:flex-none"
        >
          {directions.map((item) => (
            <option key={item.slug} value={item.slug}>
              {localized(item, 'name')} · {localized(item, 'region')}
            </option>
          ))}
        </select>
      )}

      <nav
        aria-label={t('direction.screens')}
        className="order-last hidden basis-full items-center gap-1 overflow-x-auto [scrollbar-width:none] sm:mt-2 sm:flex lg:hidden"
      >
        {screens.map((item) => {
          const active = item.id === screen?.id;
          return (
            <HeaderNavLink
              key={item.id}
              href={screenHref(direction, item)}
              active={active}
              onClick={(event) => onLinkClick(event, item.id)}
            >
              {localized(item)}
            </HeaderNavLink>
          );
        })}
      </nav>

      {overdue > 0 && (
        <Link
          href={`/d/${direction.slug}/${directionModule.alerts.screen}`}
          prefetch={false}
          onClick={(event) => onLinkClick(event, directionModule.alerts.screen)}
          className="hidden shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[13px] font-semibold text-rose-700 hover:bg-rose-100 sm:flex"
        >
          <AlertTriangle size={14} aria-hidden="true" />
          {t('direction.overdue', { n: overdue })}
        </Link>
      )}

      <div aria-hidden="true" className="hidden sm:block sm:flex-1" />
      {showDemoRoles && (
        <DemoRoleSelect value={demoRoleId} onChange={onRoleChange} roles={directionModule.roles} />
      )}
      <LanguageSwitch />
      <AccountButton account={account} />
    </header>
  );
}

/** Staff sign in here; once in, the same place signs out. */
function AccountButton({ account }) {
  const { t } = useI18n();
  if (account.signedIn) {
    return (
      <button
        type="button"
        onClick={account.logout}
        aria-label={t('account.signOut')}
        className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-city-border bg-white px-3 text-[13px] text-city-text hover:border-gov-600 lg:hidden"
      >
        <LogOut size={15} aria-hidden="true" />
        <span className="hidden sm:inline">{t('account.signOut')}</span>
      </button>
    );
  }
  return (
    <Link
      href="/auth/sign-in"
      prefetch={false}
      aria-label={t('account.signIn')}
      className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-md bg-gov-600 px-3 text-[13px] font-semibold text-white hover:bg-gov-700"
    >
      <LogIn size={15} aria-hidden="true" />
      <span className="hidden sm:inline">{t('account.signIn')}</span>
    </Link>
  );
}

function StaffOnly({ signedIn, onSignOut }) {
  const { t } = useI18n();
  return (
    <main className="glass-scope flex min-h-dvh flex-col">
      <CenteredMessage
        title={t('account.staffTitle')}
        text={signedIn ? t('account.noRoleHere') : t('account.staffText')}
      >
        {signedIn ? (
          <button
            type="button"
            onClick={onSignOut}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-md border border-city-border bg-white px-4 text-[14px] font-medium text-city-text hover:border-gov-600"
          >
            <LogOut size={16} aria-hidden="true" />
            {t('account.signOut')}
          </button>
        ) : (
          <Link
            href="/auth/sign-in"
            prefetch={false}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-md bg-gov-600 px-4 text-[14px] font-semibold text-white hover:bg-gov-700"
          >
            <LogIn size={16} aria-hidden="true" />
            {t('account.signIn')}
          </Link>
        )}
        <div className="mt-3">
          <a
            href={PUBLIC_SITE_URL}
            className="inline-flex min-h-11 items-center text-[14px] font-medium text-gov-600 underline-offset-2 hover:underline"
          >
            ← {t('account.backToResidents')}
          </a>
        </div>
      </CenteredMessage>
    </main>
  );
}

function CenteredMessage({ title, text, children }) {
  return (
    <div className="flex flex-1 items-center justify-center px-5 py-16 text-center">
      <div className="max-w-[420px]">
        <h1 className="text-[28px] font-semibold tracking-[-0.02em] text-city-text">{title}</h1>
        {text && <p className="mt-2 text-[14px] leading-6 text-city-muted">{text}</p>}
        {children}
      </div>
    </div>
  );
}

function BackToDirections() {
  const { t } = useI18n();
  return (
    <Link
      href={SITE_HOME}
      className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-gov-600 bg-white px-4 text-[14px] font-semibold text-gov-600 hover:bg-gov-50"
    >
      {t('direction.back')}
    </Link>
  );
}

function MapScreen({ direction, directionModule }) {
  return (
    <div className="relative min-h-[420px] flex-1 overflow-hidden">
      <div className="absolute inset-0">
        <YandexMap
          reports={[]}
          center={[direction.map_lat, direction.map_lng]}
          zoom={direction.map_zoom}
        />
      </div>
      <div className="pointer-events-none absolute inset-x-3 bottom-12 flex justify-center">
        <div className="rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] text-city-muted">
          {directionModule.mapEmptyText}
        </div>
      </div>
    </div>
  );
}

export default function DirectionWorkspace() {
  const { slug, screen: screenId } = useParams();
  const { items, loading, error, retry } = useDirections();
  const { t } = useI18n();

  if (loading) {
    return <div className="min-h-screen animate-pulse bg-city-bg" aria-busy="true" />;
  }

  const direction = items.find((item) => item.slug === slug);

  if (error || !direction) {
    return (
      <main className="flex min-h-screen flex-col bg-city-bg">
        {error ? (
          <CenteredMessage title={t('direction.failed')}>
            <button
              type="button"
              onClick={retry}
              className="mt-4 min-h-11 rounded-lg border border-gov-600 bg-white px-4 text-[14px] font-semibold text-gov-600 hover:bg-gov-50"
            >
              {t('common.retry')}
            </button>
          </CenteredMessage>
        ) : (
          <CenteredMessage title={t('direction.notFound')}>
            <BackToDirections />
          </CenteredMessage>
        )}
      </main>
    );
  }

  return (
    <DirectionBody
      key={direction.slug}
      direction={direction}
      directions={items}
      screenId={screenId}
    />
  );
}

function DirectionBody({ direction, directions, screenId: initialScreenId }) {
  const { user, logout } = useCityEye();
  const { t, localized } = useI18n();
  const directionModule = getDirectionModule(direction.module);
  const {
    screenId,
    key: navKey,
    value: navValue,
  } = useDirectionScreenState(direction.slug, initialScreenId);
  const screen = resolveDirectionScreen(directionModule, screenId);
  const ModuleWorkspace = MODULE_WORKSPACES[direction.module];

  const [demoRoleId, setDemoRoleId] = useState(
    () =>
      resolveDirectionRole(
        directionModule,
        window.localStorage.getItem(roleStorageKey(direction.slug)),
      ).id,
  );

  function changeRole(nextRoleId) {
    window.localStorage.setItem(roleStorageKey(direction.slug), nextRoleId);
    setDemoRoleId(nextRoleId);
  }

  // An account's role is its own in this direction; demo roles are for visitors only.
  const signedIn = Boolean(user && !user.demo);
  const [accountRole, setAccountRole] = useState(null);

  useEffect(() => {
    if (!signedIn) return undefined;
    let cancelled = false;
    getMyDirectionRole(direction.slug)
      .then((role) => {
        if (!cancelled) setAccountRole(role);
      })
      .catch(() => {
        if (!cancelled) setAccountRole('resident');
      });
    return () => {
      cancelled = true;
    };
  }, [signedIn, direction.slug]);

  const showDemoRoles = DEMO_AUTH_ENABLED && !signedIn && !IS_PUBLIC_SITE;
  const account = {
    signedIn,
    name: signedIn ? user.name || user.full_name || user.email : null,
    logout,
  };
  const roleId = signedIn ? (accountRole ?? 'resident') : showDemoRoles ? demoRoleId : 'resident';
  const roleLoading = signedIn && !accountRole;
  const allowed = canSeeScreen(screen, roleId);
  const homeScreen = directionModule.homeScreens?.[roleId];

  // Someone at work starts where the work is. A link to a screen is left alone.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || roleLoading) return;
    landed.current = true;
    if (homeScreen && !initialScreenId && !window.location.search) {
      navValue.goTo(homeScreen, { replace: true });
    }
  }, [roleLoading, homeScreen, initialScreenId, navValue]);

  const overdue = useOverdueCount(direction.slug, canSeeAlerts(directionModule, roleId));
  const reviewScreen = directionModule.topicReview?.[roleId] ?? null;
  const toReview = useTopicReviewCount(direction.slug, roleId, Boolean(reviewScreen));
  const screens = directionModule.screens
    .filter((item) => canSeeScreen(item, roleId))
    .sort(
      (a, b) =>
        Number(b.id === homeScreen) - Number(a.id === homeScreen) ||
        (a.order ?? 5) - (b.order ?? 5),
    );
  const tabs = screens.map((item) => ({
    href: screenHref(direction, item),
    label: localized(item, 'shortLabel') ?? localized(item),
    fullLabel: localized(item),
    icon: SCREEN_ICONS[item.id] ?? MapIcon,
    active: item.id === screen?.id,
    ...(item.id === reviewScreen
      ? { badge: toReview, badgeLabel: t('review.badge') }
      : { badge: item.id === directionModule.alerts?.screen ? overdue : 0 }),
    secondary: Boolean(item.secondary),
    onClick: (event) => navValue.onLinkClick(event, item.id),
  }));
  const hasTabs = tabs.length > 1;

  // A staff site is for staff only: a visitor is asked to sign in, and an
  // account without a role here is told so.
  if (roleId === 'resident' && !roleLoading) {
    return <StaffOnly signedIn={signedIn} onSignOut={logout} />;
  }

  return (
    <DirectionNavProvider value={navValue}>
      <div
        className="glass-scope flex min-h-dvh"
        style={{ '--tabbar-h': hasTabs ? TABBAR_HEIGHT : '0px' }}
      >
        {hasTabs && (
          <SideNav
            title={localized(direction, 'name')}
            subtitle={localized(direction, 'region')}
            items={tabs}
            account={account}
          />
        )}
        <div className={`flex min-w-0 flex-1 flex-col print:pl-0 ${hasTabs ? 'lg:pl-64' : ''}`}>
          <DirectionHeader
            direction={direction}
            directions={directions}
            directionModule={directionModule}
            screens={screens}
            screen={screen}
            demoRoleId={demoRoleId}
            showDemoRoles={showDemoRoles}
            overdue={overdue}
            onRoleChange={changeRole}
            account={account}
            withSideNav={hasTabs}
          />
          <main className="flex flex-1 flex-col pb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] sm:pb-0">
            {!screen && (
              <CenteredMessage title={t('direction.noScreen')}>
                <BackToDirections />
              </CenteredMessage>
            )}
            {roleLoading && screen && !allowed && (
              <div className="flex-1 animate-pulse bg-city-surface2" aria-busy="true" />
            )}
            {screen && !allowed && !roleLoading && (
              <CenteredMessage title={t('direction.denied')} text={t('direction.deniedText')}>
                <Link
                  href={`/d/${direction.slug}`}
                  prefetch={false}
                  onClick={(event) => navValue.onLinkClick(event, directionModule.screens[0].id)}
                  className="mt-4 inline-block rounded-lg bg-gov-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-gov-700"
                >
                  {t('direction.toMap')}
                </Link>
              </CenteredMessage>
            )}
            {ModuleWorkspace && !roleLoading && (
              <ModuleWorkspace
                key={roleId}
                direction={direction}
                screenId={allowed && screen?.ready ? screen.id : null}
                navKey={navKey}
                roleId={roleId}
              />
            )}
            {allowed && screen?.id === 'map' && !screen.ready && (
              <MapScreen direction={direction} directionModule={directionModule} />
            )}
            {allowed && screen && !screen.ready && screen.id !== 'map' && (
              <CenteredMessage title={localized(screen)} text={t('direction.soon')} />
            )}
          </main>
        </div>
        {hasTabs && <BottomTabs items={tabs} />}
      </div>
    </DirectionNavProvider>
  );
}
