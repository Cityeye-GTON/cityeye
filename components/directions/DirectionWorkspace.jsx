'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { DEMO_AUTH_ENABLED } from '../../lib/client/demoAuth';
import {
  getDirectionModule,
  resolveDirectionRole,
  resolveDirectionScreen,
} from '../../lib/directions/modules';
import { useCityEye } from '../app/CityEyeProvider';
import { useDirections } from './useDirections';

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

function roleStorageKey(slug) {
  return `cityeye_direction_role:${slug}`;
}

function DirectionHeader({ direction, directions, directionModule, screen, roleId, onRoleChange }) {
  const router = useRouter();

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-city-border bg-white px-3 py-2.5 sm:px-5">
      <Link href="/" className="text-[15px] font-bold tracking-[-0.3px] text-city-text">
        CityEye
      </Link>

      <select
        aria-label="Направление"
        value={direction.slug}
        onChange={(event) => router.push(`/d/${event.target.value}`)}
        className="min-w-0 flex-1 rounded-lg border border-city-border bg-white px-2.5 py-1.5 text-[13px] font-medium text-city-text sm:!w-auto sm:flex-none"
      >
        {directions.map((item) => (
          <option key={item.slug} value={item.slug}>
            {item.name} · {item.region}
          </option>
        ))}
      </select>

      <nav
        aria-label="Экраны направления"
        className="flex w-full items-center gap-1 overflow-x-auto [scrollbar-width:none] sm:w-auto"
      >
        {directionModule.screens.map((item, index) => {
          const active = item.id === screen?.id;
          return (
            <Link
              key={item.id}
              href={index === 0 ? `/d/${direction.slug}` : `/d/${direction.slug}/${item.id}`}
              aria-current={active ? 'page' : undefined}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] transition ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'text-city-muted hover:bg-city-surface2 hover:text-city-text'
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>

      {DEMO_AUTH_ENABLED && (
        <label className="ml-auto flex items-center gap-1.5 whitespace-nowrap text-[13px] text-city-muted">
          Демо, роль:
          <select
            value={roleId}
            onChange={(event) => onRoleChange(event.target.value)}
            className="!w-auto rounded-lg border border-city-border bg-white px-2 py-1.5 text-[13px] text-city-text"
          >
            {directionModule.roles.map((role) => (
              <option key={role.id} value={role.id}>
                {role.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </header>
  );
}

function CenteredMessage({ title, text, children }) {
  return (
    <div className="flex flex-1 items-center justify-center px-5 py-16 text-center">
      <div className="max-w-[420px]">
        <h1 className="text-[20px] font-bold text-city-text">{title}</h1>
        {text && <p className="mt-2 text-[14px] leading-6 text-city-muted">{text}</p>}
        {children}
      </div>
    </div>
  );
}

function BackToDirections() {
  return (
    <Link
      href="/"
      className="glass-button-secondary mt-4 inline-block px-4 py-2 text-[13px] text-city-text"
    >
      К выбору направления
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
        <div className="rounded-full border border-city-border bg-white/95 px-4 py-2 text-[13px] text-city-muted shadow-sm">
          {directionModule.mapEmptyText}
        </div>
      </div>
    </div>
  );
}

export default function DirectionWorkspace() {
  const { slug, screen: screenId } = useParams();
  const { items, loading, error, retry } = useDirections();

  if (loading) {
    return <div className="min-h-screen animate-pulse bg-city-bg" aria-busy="true" />;
  }

  const direction = items.find((item) => item.slug === slug);

  if (error || !direction) {
    return (
      <main className="flex min-h-screen flex-col bg-city-bg">
        {error ? (
          <CenteredMessage title="Не удалось загрузить направление">
            <button
              type="button"
              onClick={retry}
              className="glass-button-secondary mt-4 px-4 py-2 text-[13px]"
            >
              Повторить
            </button>
          </CenteredMessage>
        ) : (
          <CenteredMessage title="Такого направления нет">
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

function DirectionBody({ direction, directions, screenId }) {
  const { user } = useCityEye();
  const directionModule = getDirectionModule(direction.module);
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

  const accountRole =
    user && !user.demo ? (directionModule.accountRoles?.[user.role] ?? 'resident') : 'resident';
  const roleId = DEMO_AUTH_ENABLED ? demoRoleId : accountRole;

  return (
    <div className="flex min-h-screen flex-col bg-city-bg">
      <DirectionHeader
        direction={direction}
        directions={directions}
        directionModule={directionModule}
        screen={screen}
        roleId={demoRoleId}
        onRoleChange={changeRole}
      />
      <main className="flex flex-1 flex-col">
        {!screen && (
          <CenteredMessage title="Такого экрана нет в этом направлении">
            <BackToDirections />
          </CenteredMessage>
        )}
        {screen?.ready && ModuleWorkspace && (
          <ModuleWorkspace direction={direction} screenId={screen.id} roleId={roleId} />
        )}
        {screen?.id === 'map' && !screen.ready && (
          <MapScreen direction={direction} directionModule={directionModule} />
        )}
        {screen && !screen.ready && screen.id !== 'map' && (
          <CenteredMessage
            title={screen.label}
            text="Этот экран в подготовке и появится на следующих шагах."
          />
        )}
      </main>
    </div>
  );
}
