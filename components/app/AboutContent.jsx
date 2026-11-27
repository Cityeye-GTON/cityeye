'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTerritorySlug } from '../../lib/client/territory';
import { residentBotLink } from '../../lib/telegram/deepLink';
import { PageLayout } from './PageLayout';

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || '';

/** Deadlines and the systemic rule as the staff set them (GET /api/public/rules). */
function usePublicRules() {
  const [state, setState] = useState({ territories: null, error: false });
  useEffect(() => {
    let cancelled = false;
    fetch('/api/public/rules')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        if (!cancelled) setState({ territories: json.territories ?? [], error: false });
      })
      .catch(() => {
        if (!cancelled) setState({ territories: null, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

// «область Абай» at the start of a line: «Область Абай».
const cap = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

function hoursText(n) {
  const last = n % 10;
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return `${n} часов`;
  if (last === 1) return `${n} час`;
  if (last >= 2 && last <= 4) return `${n} часа`;
  return `${n} часов`;
}

function Section({ title, children }) {
  return (
    <section className="rounded-[16px] border border-city-border bg-white p-5 sm:p-6">
      <h2 className="text-[18px] font-semibold text-city-text">{title}</h2>
      <div className="mt-2 text-[15px] leading-7 text-city-text">{children}</div>
    </section>
  );
}

function Pending({ error }) {
  return error ? (
    <p className="text-city-muted">Не удалось загрузить. Обновите страницу позже.</p>
  ) : (
    <div className="flex flex-col gap-2" aria-busy="true">
      <span className="block h-4 w-3/4 animate-pulse rounded-[6px] bg-city-surface2" />
      <span className="block h-4 w-1/2 animate-pulse rounded-[6px] bg-city-surface2" />
    </div>
  );
}

export function AboutContent() {
  const { territories, error } = usePublicRules();
  const botLink = residentBotLink(useTerritorySlug(), BOT);
  const voice = territories?.filter((item) => item.module === 'district_voice') ?? [];
  const waste = territories?.filter((item) => item.module === 'waste_sites') ?? [];

  return (
    <PageLayout maxWidth="max-w-[860px]">
      <h1 className="text-[28px] font-semibold text-city-text">О проекте</h1>
      <p className="mt-2 text-[15px] text-city-muted">
        Жители сообщают о проблемах города, службы решают их в срок, результат виден всем.
      </p>

      <div className="mt-6 flex flex-col gap-4">
        <Section title="Кто отвечает за пилот">
          {territories ? (
            <ul className="flex flex-col gap-1.5">
              {voice.map((item) => (
                <li key={item.slug}>
                  <b className="font-semibold">{cap(item.region)}</b> — обращения жителей. Каждую
                  тему ведёт ответственная служба акимата.
                </li>
              ))}
              {waste.map((item) => (
                <li key={item.slug}>
                  <b className="font-semibold">{cap(item.region)}</b> — мусорные площадки. Вывозит
                  перевозчик, срок контролирует акимат.
                </li>
              ))}
            </ul>
          ) : (
            <Pending error={error} />
          )}
        </Section>

        <Section title="Сроки решения">
          {territories ? (
            <div className="flex flex-col gap-4">
              {voice.map((item) => (
                <div key={item.slug}>
                  <div className="text-[14px] text-city-muted">{cap(item.region)}</div>
                  <table className="mt-1 w-full text-left">
                    <tbody>
                      {item.topics.map((row) => (
                        <tr key={row.topic} className="border-b border-city-border last:border-0">
                          <td className="py-1.5 pr-4">{row.topic}</td>
                          <td className="whitespace-nowrap py-1.5 text-right tabular-nums">
                            {row.days} дн.
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
              {waste.map((item) => (
                <div key={item.slug}>
                  <div className="text-[14px] text-city-muted">{cap(item.region)}</div>
                  <p className="mt-1">
                    Переполненная площадка — вывоз в течение {hoursText(item.deadline_hours)}.
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <Pending error={error} />
          )}
        </Section>

        <Section title="Что такое системная проблема">
          {territories ? (
            voice.map((item) => (
              <p key={item.slug}>
                Если за {item.systemic.window_days} дн. приходит {item.systemic.min_reports} и
                больше обращений по одной теме в радиусе {item.systemic.radius_m} м, они
                объединяются в одну проблему. Её решают целиком, а результат видят все, кто сообщил.
              </p>
            ))
          ) : (
            <Pending error={error} />
          )}
        </Section>

        <Section title="Как защищены данные">
          <p>
            Имя и телефон не нужны. Текст и фото обращения видят только сотрудники акимата и служб;
            на карте — тема, район, срок и статус.{' '}
            <Link href="/privacy" className="text-gov-700 underline underline-offset-2">
              Подробнее об обработке данных
            </Link>
          </p>
        </Section>

        <Section title="Telegram-бот">
          {botLink ? (
            <>
              <p>
                В Telegram можно сообщить о проблеме, узнать, что с вашими обращениями, и отметить
                состояние контейнерной площадки по QR-коду. Бот —{' '}
                <a
                  href={`https://t.me/${BOT}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-gov-700 underline underline-offset-2"
                >
                  @{BOT}
                </a>
                .
              </p>
              <a
                href={botLink}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center rounded-[10px] border border-city-border bg-white px-4 py-2 text-[14px] font-semibold text-gov-700 hover:bg-city-surface2"
              >
                Написать в Telegram
              </a>
            </>
          ) : (
            <p>Ссылка на бота будет указана здесь.</p>
          )}
        </Section>

        <Section title="Контакты">
          <p>Будут указаны после согласования с акиматом.</p>
        </Section>
      </div>
    </PageLayout>
  );
}
