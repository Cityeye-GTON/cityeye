import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  Building2,
  KeyRound,
  Landmark,
  Mail,
  MapPin,
  MapPinned,
  Route,
  ShieldCheck,
  Timer,
  UserRound,
} from 'lucide-react';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/client/supabase';
import { buildDemoUser, DEMO_AUTH_ENABLED, DEMO_PRESETS } from '../lib/client/demoAuth';
import { Button, Card } from './ui';

const AUTH_TARGET_STORAGE_KEY = 'cityeye_auth_target';

const ROLE_META = {
  citizen: {
    label: 'Гражданин',
    subtitle: 'Подать обращение и отслеживать статус',
    icon: UserRound,
  },
  business: {
    label: 'Подрядчик',
    subtitle: 'Получение и выполнение рабочих заданий от акимата',
    icon: Building2,
  },
  government: {
    label: 'Акимат',
    subtitle: 'Панель управления городской инфраструктурой',
    icon: Landmark,
  },
};

const BRAND_FEATURES = [
  {
    icon: MapPinned,
    title: 'Карта обращений в реальном времени',
    text: 'Жители отмечают проблемы городской среды на живой карте Алматы.',
  },
  {
    icon: Route,
    title: 'Автоматическая маршрутизация по департаментам',
    text: 'Каждое обращение попадает в профильный департамент акимата.',
  },
  {
    icon: Timer,
    title: 'Контроль SLA и исполнения',
    text: 'Сроки реагирования и исполнения фиксируются и контролируются.',
  },
];

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.23 1.25-.94 2.3-2 3.01l3.24 2.52c1.89-1.74 2.98-4.31 2.98-7.37 0-.7-.06-1.37-.18-2.02H12z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 4.96-.9 6.61-2.43l-3.24-2.52c-.9.6-2.06.95-3.37.95-2.59 0-4.79-1.75-5.58-4.11H3.08v2.58A9.99 9.99 0 0012 22z"
      />
      <path
        fill="#4A90E2"
        d="M6.42 13.89A5.99 5.99 0 016.1 12c0-.66.11-1.3.32-1.89V7.53H3.08A9.99 9.99 0 002 12c0 1.6.38 3.11 1.08 4.47l3.34-2.58z"
      />
      <path
        fill="#FBBC05"
        d="M12 6a5.43 5.43 0 013.85 1.5l2.89-2.89C16.95 2.96 14.69 2 12 2a9.99 9.99 0 00-8.92 5.53l3.34 2.58C7.21 7.75 9.41 6 12 6z"
      />
    </svg>
  );
}

function RoleCard({ meta, active = false, onClick, badge }) {
  const Icon = meta.icon;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border p-3 text-left transition ${
        active
          ? 'border-gov-600 bg-gov-50'
          : 'border-city-border bg-white hover:border-city-border-hover hover:bg-city-surface2'
      }`}
    >
      <span
        className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
          active
            ? 'border-gov-200 bg-white text-gov-600'
            : 'border-city-border bg-city-surface2 text-city-muted'
        }`}
      >
        <Icon size={18} />
      </span>
      <div
        className={`mt-2 text-[13px] font-semibold ${active ? 'text-gov-700' : 'text-city-text'}`}
      >
        {meta.label}
      </div>
      {badge}
    </button>
  );
}

function RoleSwitch({ role, onChange, onGov }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {['citizen', 'business'].map((currentRole) => (
        <RoleCard
          key={currentRole}
          meta={ROLE_META[currentRole]}
          active={role === currentRole}
          onClick={() => onChange(currentRole)}
        />
      ))}

      <RoleCard
        meta={ROLE_META.government}
        onClick={onGov}
        badge={
          <span className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-gov-gold">
            <span className="h-1 w-1 rounded-full bg-gov-gold" />
            Госслужба
          </span>
        }
      />
    </div>
  );
}

function Field({ label, icon: Icon, type = 'text', value, onChange, placeholder, autoComplete }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-city-muted">
        {label}
      </span>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-city-subtle">
          <Icon size={16} />
        </span>
        <input
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          autoComplete={autoComplete}
          className="h-12 w-full rounded-xl border border-city-border bg-white pl-10 pr-4 text-sm text-city-text outline-none transition placeholder:text-city-subtle focus:border-gov-600 focus:ring-2 focus:ring-gov-100"
        />
      </div>
    </label>
  );
}

function PendingApprovalCard({ user, onLogout, onClose }) {
  return (
    <div className="grid gap-4">
      <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
        <ShieldCheck size={22} />
      </div>
      <div>
        <h2 className="text-[24px] font-bold tracking-tight text-city-text">
          Заявка подрядчика отправлена
        </h2>
        <p className="mt-2 text-sm leading-6 text-city-muted">
          Аккаунт <strong className="text-city-text">{user?.email}</strong> создан. Кабинет
          подрядчика откроется после смены статуса на{' '}
          <strong className="text-city-text">active</strong>.
        </p>
      </div>

      <div className="rounded-xl border border-city-border bg-city-surface2 p-4 text-sm leading-6 text-city-muted">
        В текущем проекте contractor-профили проходят через{' '}
        <strong className="text-city-text">pending_approval</strong>. Пока можно вернуться к карте
        или выйти из сессии.
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="primary" onClick={onClose}>
          Вернуться
        </Button>
        <Button type="button" variant="secondary" onClick={onLogout}>
          Выйти
        </Button>
      </div>
    </div>
  );
}

async function fetchAuthSettings() {
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_ANON_KEY },
    });

    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export default function AuthPage({
  view,
  roleHint = 'citizen',
  user,
  loading = false,
  externalError,
  onViewChange,
  onRoleChange,
  onBack,
  onLogout,
  onDemoLogin,
}) {
  const [selectedRole, setSelectedRole] = useState(roleHint);
  const [formMode, setFormMode] = useState(view === 'sign-up' ? 'sign-up' : 'sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [district, setDistrict] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [authSettings, setAuthSettings] = useState(null);

  useEffect(() => {
    fetchAuthSettings().then(setAuthSettings);
  }, []);

  useEffect(() => {
    if (view === 'gov') {
      setSelectedRole('government');
      return;
    }
    setSelectedRole(roleHint === 'government' ? 'citizen' : roleHint);
  }, [roleHint, view]);

  useEffect(() => {
    setFormMode(view === 'sign-up' ? 'sign-up' : 'sign-in');
    setError('');
    setNotice('');
  }, [view]);

  const googleEnabled = authSettings?.external?.google === true;
  const emailConfirmationRequired = authSettings?.mailer_autoconfirm === false;
  const showPendingBusiness = user?.role === 'business' && user?.status === 'pending_approval';
  const activeRole = view === 'gov' ? 'government' : selectedRole;
  const activeMeta = useMemo(() => ROLE_META[activeRole], [activeRole]);
  const demoEmailSet = useMemo(
    () => new Set(Object.values(DEMO_PRESETS).map((preset) => preset.email.toLowerCase())),
    [],
  );

  function writeAuthTarget(target) {
    if (typeof window === 'undefined') return;
    if (!target) {
      window.sessionStorage.removeItem(AUTH_TARGET_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(AUTH_TARGET_STORAGE_KEY, target);
  }

  function mapKnownAuthError(authError, role) {
    const message = authError?.message || 'Не удалось выполнить вход.';
    const normalized = message.toLowerCase();
    const normalizedEmail = email.trim().toLowerCase();

    if (normalized.includes('email not confirmed')) {
      return 'Email ещё не подтверждён. Завершите подтверждение в письме и войдите снова.';
    }

    if (normalized.includes('invalid login credentials') && demoEmailSet.has(normalizedEmail)) {
      return 'Для demo-аккаунтов ниже включён быстрый вход. Эти профили есть в roles/profiles, но не заведены как обычные пароли Supabase Auth.';
    }

    if (role === 'government' && normalized.includes('invalid login credentials')) {
      return 'Gov-flow не прошёл: либо аккаунт не создан в Auth, либо пароль неверный.';
    }

    return message;
  }

  async function handleGoogleAuth() {
    if (!googleEnabled) {
      setError(
        'Google login выключен в текущем Supabase-проекте. Включите Google provider в Supabase Auth.',
      );
      return;
    }

    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      writeAuthTarget('map');
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo },
      });

      if (authError) throw authError;
    } catch (authError) {
      writeAuthTarget(null);
      setError(mapKnownAuthError(authError, 'citizen'));
      setSubmitting(false);
    }
  }

  function handleDemoAccess(role) {
    if (!DEMO_AUTH_ENABLED) return;
    const demoUser = buildDemoUser(role);
    if (!demoUser) return;
    onDemoLogin?.(
      demoUser,
      role === 'government' ? 'gov' : role === 'business' ? 'business' : 'map',
    );
  }

  async function handleCitizenOrBusinessSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      if (formMode === 'sign-in') {
        writeAuthTarget(selectedRole === 'business' ? 'business' : 'map');
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });

        if (authError) throw authError;
        setNotice('Подключаем сессию…');
        return;
      }

      const metadata =
        selectedRole === 'business'
          ? {
              requested_role: 'business',
              organization_name: organizationName.trim(),
              company_name: organizationName.trim(),
              contact_person: contactPerson.trim(),
              full_name: contactPerson.trim(),
              district: district.trim(),
            }
          : {
              requested_role: 'citizen',
              full_name: fullName.trim(),
            };

      const { data, error: authError } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: {
          data: metadata,
        },
      });

      if (authError) throw authError;
      writeAuthTarget(selectedRole === 'business' ? 'business' : 'map');

      if (!data.session) {
        setNotice(
          emailConfirmationRequired
            ? 'Регистрация прошла. В текущем Supabase-проекте нужно подтвердить email, только после этого вход станет активным.'
            : 'Аккаунт создан. Войдите с указанными реквизитами.',
        );
      } else {
        setNotice(
          selectedRole === 'business'
            ? 'Заявка подрядчика отправлена на подтверждение.'
            : 'Аккаунт создан. Подключаем сессию…',
        );
      }
    } catch (authError) {
      writeAuthTarget(null);
      setError(mapKnownAuthError(authError, selectedRole));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGovernmentSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      writeAuthTarget('gov');
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (authError) throw authError;
      setNotice('Проверяем gov-доступ…');
    } catch (authError) {
      writeAuthTarget(null);
      setError(mapKnownAuthError(authError, 'government'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen bg-city-bg">
      <aside className="relative hidden w-[45%] min-h-screen flex-col overflow-hidden bg-gradient-to-b from-gov-800 via-gov-700 to-gov-900 p-10 lg:flex xl:p-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.05) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: 'radial-gradient(ellipse at top, rgba(255,255,255,0.08), transparent 55%)',
          }}
        />

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="relative flex min-h-full flex-1 flex-col"
        >
          <div className="flex items-center gap-3">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-gov-gold/60 text-gov-gold">
              <MapPin size={24} />
            </span>
            <span className="text-3xl font-extrabold tracking-tight text-white">CityEye</span>
          </div>

          <div className="flex flex-1 flex-col justify-center py-12">
            <div className="h-0.5 w-10 bg-gov-gold" />
            <p className="mt-5 max-w-md text-xl font-semibold leading-8 text-white/90">
              Единая система мониторинга городской среды
            </p>

            <ul className="mt-10 grid gap-6">
              {BRAND_FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <li key={feature.title} className="flex items-start gap-4">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 text-gov-gold">
                      <Icon size={18} />
                    </span>
                    <div>
                      <div className="text-[15px] font-semibold text-white">{feature.title}</div>
                      <div className="mt-1 text-sm leading-6 text-white/60">{feature.text}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="text-xs text-white/50">Акимат города Алматы</div>
        </motion.div>
      </aside>

      <main className="flex min-h-screen flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="w-full max-w-[420px]"
        >
          <div className="mb-8 flex flex-col items-center lg:hidden">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gov-600 text-white shadow-matte">
              <MapPin size={24} />
            </span>
            <span className="mt-3 text-2xl font-extrabold tracking-tight text-city-text">
              CityEye
            </span>
            <span className="mt-2 h-0.5 w-10 bg-gov-gold" />
          </div>

          <Card className="p-6 shadow-matte-lg sm:p-8">
            <div className="mb-6">
              {view === 'gov' ? (
                <div className="mb-3">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={ArrowLeft}
                    onClick={() => onViewChange('sign-in')}
                  >
                    Назад
                  </Button>
                </div>
              ) : null}
              <div className="text-[11px] font-semibold uppercase tracking-wider text-city-muted">
                {view === 'gov' ? 'Gov auth' : 'Государственная платформа'}
              </div>
              <h1 className="mt-2 text-[24px] font-bold tracking-tight text-city-text">
                {view === 'gov'
                  ? 'Вход для акимата'
                  : formMode === 'sign-up'
                    ? 'Регистрация'
                    : 'Вход в систему'}
              </h1>
              <div className="mt-3 h-0.5 w-10 bg-gov-gold" />
              <p className="mt-3 text-sm leading-6 text-city-muted">
                {view === 'gov'
                  ? 'Доступ для сотрудников аппарата акимата города Алматы.'
                  : activeMeta.subtitle}
              </p>
            </div>

            {showPendingBusiness ? (
              <PendingApprovalCard user={user} onLogout={onLogout} onClose={onBack} />
            ) : (
              <div className="grid gap-4">
                {view !== 'gov' ? (
                  <>
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-city-border bg-city-surface2 p-1">
                      {['sign-in', 'sign-up'].map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onViewChange(mode)}
                          className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
                            formMode === mode
                              ? 'bg-gov-600 text-white shadow-matte'
                              : 'text-city-muted hover:bg-white hover:text-city-text'
                          }`}
                        >
                          {mode === 'sign-in' ? 'Вход' : 'Регистрация'}
                        </button>
                      ))}
                    </div>

                    <RoleSwitch
                      role={selectedRole}
                      onChange={(role) => {
                        setSelectedRole(role);
                        onRoleChange?.(role);
                      }}
                      onGov={() => onViewChange('gov')}
                    />
                  </>
                ) : null}

                {DEMO_AUTH_ENABLED ? (
                  <div className="rounded-card border border-city-border bg-city-surface2 p-4">
                    <div className="flex items-start gap-3">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gov-600 text-white">
                        <KeyRound size={15} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-city-text">
                          Быстрый demo-доступ
                        </div>
                        <div className="mt-0.5 text-xs leading-5 text-city-muted">
                          Для защиты доступны быстрые входы по ролям. Живые роли лежат в `profiles`,
                          а пароли Supabase для demo email не заведены.
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-3">
                      {Object.values(DEMO_PRESETS).map((preset) => (
                        <div key={preset.role} className="grid gap-1">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            onClick={() => handleDemoAccess(preset.role)}
                          >
                            {preset.label}
                          </Button>
                          <div className="truncate text-center text-[11px] text-city-subtle">
                            {preset.email}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="rounded-xl border border-city-border bg-city-surface2 p-3.5 text-[13px] leading-6 text-city-muted">
                  <span className="font-semibold text-city-text">Supabase:</span> Google{' '}
                  <strong className="text-city-text">{googleEnabled ? 'on' : 'off'}</strong>, email
                  confirmation{' '}
                  <strong className="text-city-text">
                    {emailConfirmationRequired ? 'on' : 'off'}
                  </strong>
                </div>

                {error || externalError || notice ? (
                  <div
                    className={`rounded-xl border px-4 py-3 text-sm ${
                      error || externalError
                        ? 'border-rose-200 bg-rose-50 text-rose-700'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {error || externalError || notice}
                  </div>
                ) : null}

                {view === 'gov' ? (
                  <form onSubmit={handleGovernmentSubmit} className="grid gap-4">
                    <Field
                      label="Gov email"
                      icon={Mail}
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="gov@cityeye.kz"
                      autoComplete="email"
                    />
                    <Field
                      label="Пароль"
                      icon={ShieldCheck}
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Введите пароль"
                      autoComplete="current-password"
                    />

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      className="w-full"
                      loading={submitting || loading}
                      icon={Landmark}
                    >
                      Войти
                    </Button>
                  </form>
                ) : (
                  <form onSubmit={handleCitizenOrBusinessSubmit} className="grid gap-4">
                    {selectedRole === 'citizen' ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="lg"
                        className="w-full"
                        onClick={handleGoogleAuth}
                        disabled={submitting || loading || !googleEnabled}
                        icon={GoogleIcon}
                      >
                        {googleEnabled ? 'Войти через Google' : 'Google сейчас недоступен'}
                      </Button>
                    ) : null}

                    {formMode === 'sign-up' && selectedRole === 'citizen' ? (
                      <Field
                        label="Ваше имя"
                        icon={UserRound}
                        value={fullName}
                        onChange={(event) => setFullName(event.target.value)}
                        placeholder="Имя и фамилия"
                        autoComplete="name"
                      />
                    ) : null}

                    {formMode === 'sign-up' && selectedRole === 'business' ? (
                      <>
                        <Field
                          label="Название компании"
                          icon={Building2}
                          value={organizationName}
                          onChange={(event) => setOrganizationName(event.target.value)}
                          placeholder="Название компании"
                          autoComplete="organization"
                        />
                        <Field
                          label="Контактное лицо"
                          icon={UserRound}
                          value={contactPerson}
                          onChange={(event) => setContactPerson(event.target.value)}
                          placeholder="Имя ответственного"
                          autoComplete="name"
                        />
                        <Field
                          label="Район"
                          icon={ShieldCheck}
                          value={district}
                          onChange={(event) => setDistrict(event.target.value)}
                          placeholder="Алматы"
                          autoComplete="address-level2"
                        />
                      </>
                    ) : null}

                    <Field
                      label="Email"
                      icon={Mail}
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@cityeye.kz"
                      autoComplete="email"
                    />
                    <Field
                      label="Пароль"
                      icon={ShieldCheck}
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Введите пароль"
                      autoComplete={formMode === 'sign-up' ? 'new-password' : 'current-password'}
                    />

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      className="w-full"
                      loading={submitting || loading}
                      icon={Mail}
                    >
                      {formMode === 'sign-up' ? 'Создать аккаунт' : 'Войти'}
                    </Button>
                  </form>
                )}
              </div>
            )}
          </Card>
        </motion.div>
      </main>
    </div>
  );
}
