'use client';

import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useI18n } from '../../lib/i18n/useI18n';

// The same pair as the district dashboard: blue for what came in, amber for what was done.
const OVERFLOWS_COLOR = '#0b4ea2';
const CLOSED_COLOR = '#d97706';

const NAMES = {
  ru: { overflows: 'Переполнения', closed: 'Убрано, с фото' },
  kk: { overflows: 'Толып кетулер', closed: 'Тазаланды, фотомен' },
};

function ChartTooltip({ active, payload, label, lang }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-city-border bg-white px-3 py-2 text-[12px] shadow-matte-xl">
      <p className="font-semibold text-city-text">
        {new Date(label).toLocaleDateString(lang === 'kk' ? 'kk-KZ' : 'ru-RU')}
      </p>
      {payload.map((item) => (
        <p key={item.dataKey} className="mt-0.5 flex items-center gap-1.5 text-city-text">
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full"
            style={{ background: item.color }}
          />
          {item.name}: <span className="font-semibold tabular-nums">{item.value}</span>
        </p>
      ))}
    </div>
  );
}

export default function WasteDailyChart({ daily }) {
  const { lang } = useI18n();
  const names = NAMES[lang] ?? NAMES.ru;
  return (
    <div className="mt-3 h-[240px]">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={daily} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id="wasteOverflows" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={OVERFLOWS_COLOR} stopOpacity={0.22} />
              <stop offset="100%" stopColor={OVERFLOWS_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#e5e7eb" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value) => `${value.slice(8, 10)}.${value.slice(5, 7)}`}
            tick={{ fontSize: 11, fill: '#6b7280' }}
            tickLine={false}
            axisLine={false}
            minTickGap={18}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fontSize: 11, fill: '#6b7280' }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip content={<ChartTooltip lang={lang} />} />
          <Legend
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12, color: '#111827' }}
          />
          <Area
            type="monotone"
            dataKey="overflows"
            name={names.overflows}
            stroke={OVERFLOWS_COLOR}
            strokeWidth={2}
            fill="url(#wasteOverflows)"
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="closed"
            name={names.closed}
            stroke={CLOSED_COLOR}
            strokeWidth={2}
            fill="transparent"
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
