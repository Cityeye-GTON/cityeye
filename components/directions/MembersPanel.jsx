'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  createDirectionInvite,
  getDirectionMembers,
  removeDirectionMember,
  resetDirectionMemberPassword,
  revokeDirectionInvite,
  setDirectionMember,
} from '../../lib/client/api';
import { getDirectionModule } from '../../lib/directions/modules';
import { useI18n } from '../../lib/i18n/useI18n';
import { useCityEye } from '../app/CityEyeProvider';

const FIELD = 'rounded-lg border border-city-border bg-white p-2 text-[14px] text-city-text';
const BUTTON =
  'min-h-11 rounded-lg border border-city-border bg-white px-4 py-2 text-[13px] font-medium text-city-text hover:border-city-border-hover disabled:opacity-50';

function RoleSelect({ roles, value, label, disabled, onChange }) {
  const { localized } = useI18n();
  return (
    <select
      aria-label={label}
      required
      disabled={disabled}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={FIELD}
    >
      {roles.map((role) => (
        <option key={role.id} value={role.id}>
          {localized(role)}
        </option>
      ))}
    </select>
  );
}

/** Who works in this direction. Only the akimat, signed in to an account, can change it. */
export function MembersPanel({ direction }) {
  const { t, localized, errorText } = useI18n();
  const { user } = useCityEye();
  const signedIn = Boolean(user && !user.demo);
  const roles = getDirectionModule(direction.module).roles.filter((role) => role.id !== 'resident');

  const [members, setMembers] = useState(null);
  const [invites, setInvites] = useState([]);
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState('');
  const [newRole, setNewRole] = useState(roles[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    const list = await getDirectionMembers(direction.slug);
    setMembers(list.items);
    setInvites(list.invites);
  }, [direction.slug]);

  useEffect(() => {
    if (!signedIn) return;
    // Runs when the direction changes; `load` updates state after the network call.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().catch((loadError) => setError(errorText(loadError, 'members.loadFailed')));
  }, [signedIn, load, errorText]);

  async function run(action) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      return true;
    } catch (actionError) {
      setError(errorText(actionError, 'members.failed'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event) {
    event.preventDefault();
    setCreated(null);
    setCopied(false);
    const done = await run(async () => {
      const invite = await createDirectionInvite(direction.slug, email, newRole);
      setCreated({ link: invite.link, email: email.trim().toLowerCase() });
    });
    if (done) setEmail('');
  }

  async function resetPassword(member) {
    setCreated(null);
    setCopied(false);
    await run(async () => {
      const reset = await resetDirectionMemberPassword(direction.slug, member.user_id);
      setCreated({ link: reset.link, email: member.email, isReset: true });
    });
  }

  async function copyLink() {
    await navigator.clipboard?.writeText(created.link);
    setCopied(true);
  }

  return (
    <section className="rounded-xl border border-city-border bg-white p-4">
      <h2 className="text-[14px] font-semibold text-city-text">{t('members.title')}</h2>
      {!signedIn ? (
        <p className="mt-1 text-[13px] text-city-muted">{t('members.demo')}</p>
      ) : (
        <>
          <p className="mt-1 text-[13px] text-city-muted">{t('members.help')}</p>
          {!members ? (
            !error && (
              <div
                className="mt-3 h-16 animate-pulse rounded-lg bg-city-surface2"
                aria-busy="true"
              />
            )
          ) : (
            <ul className="mt-2 divide-y divide-city-border">
              {members.map((member) => (
                <li key={member.user_id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 basis-48 text-[13px] text-city-text">
                    <span className="block font-medium">
                      {member.name ?? member.email}
                      {member.is_self && ` (${t('members.you')})`}
                    </span>
                    <span className="block break-all text-[12px] text-city-muted">
                      {member.email}
                    </span>
                  </span>
                  <RoleSelect
                    roles={roles}
                    value={member.role}
                    label={t('members.roleFor', { email: member.email })}
                    disabled={busy}
                    onChange={(role) =>
                      run(() => setDirectionMember(direction.slug, member.email, role))
                    }
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => resetPassword(member)}
                    className={BUTTON}
                  >
                    {t('members.resetPassword')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => removeDirectionMember(direction.slug, member.user_id))}
                    className={BUTTON}
                  >
                    {t('members.remove')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            onSubmit={add}
            className="mt-3 flex flex-wrap items-center gap-2 border-t border-city-border pt-3"
          >
            <input
              type="email"
              required
              aria-label={t('members.email')}
              placeholder={t('members.email')}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={`${FIELD} min-w-0 flex-1 basis-48`}
            />
            <RoleSelect
              roles={roles}
              value={newRole}
              label={t('members.newRole')}
              disabled={busy}
              onChange={setNewRole}
            />
            <button type="submit" disabled={busy || !email.trim()} className={BUTTON}>
              {t('members.invite')}
            </button>
          </form>
          {created && (
            <div role="status" className="mt-3 rounded-lg bg-city-surface2 p-3 text-[13px]">
              <p className="text-city-text">
                {t(created.isReset ? 'members.resetReady' : 'members.linkReady', {
                  email: created.email,
                })}
              </p>
              <a href={created.link} className="mt-1 block break-all text-gov-700 underline">
                {created.link}
              </a>
              <button type="button" onClick={copyLink} className={`${BUTTON} mt-2`}>
                {copied ? t('members.copied') : t('members.copy')}
              </button>
            </div>
          )}
          {invites.length > 0 && (
            <div className="mt-3 border-t border-city-border pt-3">
              <h3 className="text-[13px] font-semibold text-city-text">{t('members.pending')}</h3>
              <ul className="mt-1 divide-y divide-city-border">
                {invites.map((invite) => (
                  <li key={invite.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 basis-48 break-all text-[13px] text-city-text">
                      {invite.email}
                      <span className="block text-[12px] text-city-muted">
                        {localized(roles.find((role) => role.id === invite.role)) ?? invite.role}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => revokeDirectionInvite(direction.slug, invite.id))}
                      className={BUTTON}
                    >
                      {t('members.revoke')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-[13px] text-rose-700">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
