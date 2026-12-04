'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { getMyDirections } from '../../lib/client/api';
import { supabase } from '../../lib/client/supabase';
import { useI18n } from '../../lib/i18n/useI18n';
import { PUBLIC_SITE_URL, SITE_DIRECTION, SITE_HOME } from '../../lib/site';
import { useCityEye } from '../app/CityEyeProvider';
import { PublicPage } from '../ui/PageParts';

const BACK_LINK =
  'mt-4 inline-flex min-h-11 items-center gap-1.5 text-[14px] font-medium text-gov-600 underline-offset-2 hover:underline';

const FIELD =
  'mt-1 min-h-12 w-full rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text';

function signInError(error, t) {
  const message = (error?.message ?? '').toLowerCase();
  if (message.includes('invalid login credentials')) return t('auth.badCredentials');
  if (message.includes('email not confirmed')) return t('auth.unconfirmed');
  if (message.includes('rate limit') || error?.status === 429) return t('auth.tooMany');
  return t('auth.failed');
}

/** One door for staff: email and password. Accounts come from invitations. */
export default function SignInPage() {
  const router = useRouter();
  const { t } = useI18n();
  const { user, logout } = useCityEye();
  const signedIn = Boolean(user && !user.demo);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [noRole, setNoRole] = useState(false);

  async function goToWork() {
    const directions = await getMyDirections();
    if (directions.length === 0) {
      setNoRole(true);
      return;
    }
    if (SITE_DIRECTION) router.push(SITE_HOME);
    else router.push(directions.length === 1 ? `/d/${directions[0].slug}` : '/');
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNoRole(false);
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (authError) {
        setError(signInError(authError, t));
        return;
      }
      await goToWork();
    } catch (signInFailure) {
      setError(signInError(signInFailure, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicPage
      narrow
      breadcrumbs={[
        { label: t('account.residentsSite'), href: PUBLIC_SITE_URL },
        { label: t('auth.title') },
      ]}
      title={t('auth.title')}
      lead={t('auth.intro')}
    >
      {signedIn && !noRole ? (
        <div className="rounded-card bg-city-surface2 p-5">
          <p className="break-all text-[14px] text-city-text">
            {t('auth.signedInAs', { email: user.email })}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => goToWork().catch(() => setError(t('auth.failed')))}
              className="min-h-11 rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700"
            >
              {t('auth.continue')}
            </button>
            <button
              type="button"
              onClick={logout}
              className="min-h-11 rounded-lg border border-gov-600 bg-white px-4 py-2 text-[14px] font-semibold text-gov-600 hover:bg-gov-50"
            >
              {t('picker.signOut')}
            </button>
          </div>
        </div>
      ) : noRole ? (
        <div role="status" className="rounded-card bg-city-surface2 p-5">
          <p className="text-[14px] font-semibold text-city-text">{t('auth.noRoleTitle')}</p>
          <p className="mt-1 text-[14px] leading-6 text-city-muted">{t('auth.noRoleText')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={PUBLIC_SITE_URL}
              className="inline-flex min-h-11 items-center rounded-lg border border-gov-600 bg-white px-4 py-2 text-[14px] font-semibold text-gov-600 hover:bg-gov-50"
            >
              {t('account.residentsSite')}
            </a>
            <button
              type="button"
              onClick={logout}
              className="min-h-11 rounded-lg border border-gov-600 bg-white px-4 py-2 text-[14px] font-semibold text-gov-600 hover:bg-gov-50"
            >
              {t('picker.signOut')}
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="rounded-card bg-city-surface2 p-5">
          <label className="block text-[13px] font-medium text-city-text">
            {t('auth.email')}
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={FIELD}
            />
          </label>
          <label className="mt-3 block text-[13px] font-medium text-city-text">
            {t('auth.password')}
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={FIELD}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="mt-4 min-h-12 w-full rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
          >
            {busy ? t('auth.signingIn') : t('auth.signIn')}
          </button>
          {error && (
            <p role="alert" className="mt-3 text-[13px] text-rose-700">
              {error}
            </p>
          )}
          <p className="mt-4 text-[13px] leading-5 text-city-muted">{t('auth.lostPassword')}</p>
        </form>
      )}
      <a href={PUBLIC_SITE_URL} className={BACK_LINK}>
        ← {t('account.backToResidents')}
      </a>
    </PublicPage>
  );
}
