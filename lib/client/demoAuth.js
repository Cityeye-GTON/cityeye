import { buildBusinessUser, buildGovernmentUser } from './userProfile';

export const DEMO_USER_STORAGE_KEY = 'cityeye_demo_user';

/**
 * Whether demo logins are allowed in the current build. Must stay `false`
 * in production — see `lib/server/featureFlags.js` for the server-side
 * counterpart. Both must be `true` for the demo flow to work end to end.
 */
export const DEMO_AUTH_ENABLED =
  (process.env.NEXT_PUBLIC_ENABLE_DEMO || '').trim().toLowerCase() === 'true';

export const DEMO_PRESETS = {
  citizen: {
    role: 'citizen',
    label: 'Житель',
    email: 'user@cityeye.kz',
    password: 'User2026',
    name: 'Аскар Нурланов',
  },
  business: {
    role: 'business',
    label: 'Подрядчик',
    email: 'business@cityeye.kz',
    password: 'Business2026',
    name: 'ТОО Алматы Сервис',
  },
  government: {
    role: 'government',
    label: 'Акимат',
    email: 'gov@cityeye.kz',
    password: 'CityEye2026',
    name: 'Акимат Алматы',
  },
};

function safeParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function buildDemoUser(role) {
  const preset = DEMO_PRESETS[role];
  if (!preset) return null;

  if (role === 'government') {
    return {
      ...buildGovernmentUser(preset.email),
      id: `demo:${preset.email}`,
      email: preset.email,
      role: 'government',
      status: 'active',
      demo: true,
      name: preset.name,
    };
  }

  if (role === 'business') {
    return {
      ...buildBusinessUser(preset.email),
      id: `demo:${preset.email}`,
      email: preset.email,
      role: 'business',
      status: 'active',
      demo: true,
      name: preset.name,
      organization_name: preset.name,
    };
  }

  return {
    id: `demo:${preset.email}`,
    email: preset.email,
    role: 'citizen',
    status: 'active',
    demo: true,
    name: preset.name,
    full_name: preset.name,
    initials: 'АН',
  };
}

export function readDemoUser() {
  if (typeof window === 'undefined') return null;
  if (!DEMO_AUTH_ENABLED) {
    // Defensive: scrub any leftover demo session from a previous build
    // where the flag was on.
    try {
      window.localStorage.removeItem(DEMO_USER_STORAGE_KEY);
    } catch {}
    return null;
  }
  const raw = window.localStorage.getItem(DEMO_USER_STORAGE_KEY);
  const parsed = raw ? safeParse(raw) : null;
  return parsed?.email && parsed?.role ? parsed : null;
}

export function writeDemoUser(user) {
  if (typeof window === 'undefined') return;
  if (!DEMO_AUTH_ENABLED) return;
  window.localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(user));
}

export function clearDemoUser() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(DEMO_USER_STORAGE_KEY);
}

export function isDemoUser(user) {
  return Boolean(user?.demo);
}
