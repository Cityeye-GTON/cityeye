'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { acceptInvite, readInvite } from '../../lib/client/api';
import { supabase } from '../../lib/client/supabase';
import { getDirectionModule } from '../../lib/directions/modules';
import { useI18n } from '../../lib/i18n/useI18n';
import { PublicPage } from '../ui/PageParts';

const MIN_PASSWORD_LENGTH = 10;
const FIELD =
  'mt-1 min-h-12 w-full rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text';

/** Where an invitation link leads: set a password, or confirm an existing account. */
export default function InvitePage() {
  const { token } = useParams();
  const router = useRouter();
  const { t, localized, errorText } = useI18n();

  const [state, setState] = useState({ invite: null, invalid: false });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    readInvite(token)
      .then((invite) => {
        if (!cancelled) setState({ invite, invalid: false });
      })
      .catch(() => {
        if (!cancelled) setState({ invite: null, invalid: true });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const { invite, invalid } = state;
  const isReset = invite?.purpose === 'reset';
  const needsNewPassword = isReset || !invite?.has_account;
  const role = invite
    ? getDirectionModule(invite.direction.module)?.roles.find((item) => item.id === invite.role)
    : null;

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { slug } = await acceptInvite(token, { name, password });
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: invite.email,
        password,
      });
      if (authError) throw authError;
      router.push(`/d/${slug}`);
    } catch (acceptError) {
      setError(errorText(acceptError, 'invite.failed'));
      setBusy(false);
    }
  }

  const title = invalid
    ? t('invite.invalidTitle')
    : invite
      ? isReset
        ? t('invite.resetTitle')
        : t('invite.title')
      : '';

  return (
    <PublicPage
      narrow
      breadcrumbs={[{ label: t('page.home'), href: '/' }, { label: title || '…' }]}
      title={title || ' '}
      lead={
        invite
          ? t('invite.intro', {
              direction: localized(invite.direction, 'name'),
              region: localized(invite.direction, 'region'),
              role: localized(role) ?? invite.role,
            })
          : invalid
            ? t('invite.invalidText')
            : null
      }
    >
        {invalid && (
          <Link
            href="/auth/sign-in"
            className="inline-flex min-h-11 items-center rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700"
          >
            {t('auth.signIn')}
          </Link>
        )}

        {!invalid && !invite && (
          <div
            className="h-64 animate-pulse rounded-card bg-city-surface2"
            aria-busy="true"
          />
        )}

        {invite && (
          <>
            <form
              onSubmit={submit}
              className="rounded-card bg-city-surface2 p-5"
            >
              <label className="block text-[13px] font-medium text-city-text">
                {t('auth.email')}
                <input
                  type="email"
                  readOnly
                  autoComplete="username"
                  value={invite.email}
                  className={`${FIELD} bg-city-surface2 text-city-muted`}
                />
              </label>
              {needsNewPassword && !isReset && (
                <label className="mt-3 block text-[13px] font-medium text-city-text">
                  {t('invite.name')}
                  <input
                    required
                    maxLength={200}
                    autoComplete="name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    className={FIELD}
                  />
                </label>
              )}
              <label className="mt-3 block text-[13px] font-medium text-city-text">
                {needsNewPassword ? t('invite.newPassword') : t('invite.existingPassword')}
                <input
                  type="password"
                  required
                  minLength={needsNewPassword ? MIN_PASSWORD_LENGTH : undefined}
                  autoComplete={needsNewPassword ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className={FIELD}
                />
              </label>
              {needsNewPassword && (
                <p className="mt-1 text-[12px] text-city-muted">
                  {t('invite.passwordHint', { n: MIN_PASSWORD_LENGTH })}
                </p>
              )}
              <button
                type="submit"
                disabled={busy}
                className="mt-4 min-h-12 w-full rounded-lg bg-gov-600 px-4 py-2 text-[14px] font-semibold text-white hover:bg-gov-700 disabled:opacity-50"
              >
                {busy ? t('common.saving') : isReset ? t('invite.resetAccept') : t('invite.accept')}
              </button>
              {error && (
                <p role="alert" className="mt-3 text-[13px] text-rose-700">
                  {error}
                </p>
              )}
            </form>
          </>
        )}
    </PublicPage>
  );
}
