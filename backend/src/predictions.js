/**
 * AI Predictions Engine — forecast urban problems from historical data.
 *
 * Analyses:
 *   1. Weekly patterns (which days spike)
 *   2. Type trends (growing / declining categories)
 *   3. District risk scores
 *   4. Resolution velocity trends
 *   5. Seasonal / weather-correlated hints
 *
 * Uses LLM to produce a natural-language forecast for the akimat.
 */

import { chatCompletion, isConfigured } from './alemServices.js';

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

const DAY_NAMES_RU = [
  'Воскресенье',
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
];

const TYPE_LABELS = {
  road: 'Дороги',
  lighting: 'Освещение',
  waste: 'Мусор',
  greenery: 'Озеленение',
  utilities: 'Коммуникации',
  parking: 'Парковка',
  vandal: 'Вандализм',
  other: 'Другое',
};

function toLower(v) {
  return String(v ?? '')
    .trim()
    .toLowerCase();
}

function normalizeType(value) {
  const s = toLower(value);
  if (s.includes('road') || s.includes('яма') || s.includes('дорог')) return 'road';
  if (s.includes('light') || s.includes('осв')) return 'lighting';
  if (s.includes('waste') || s.includes('мусор') || s.includes('свалк')) return 'waste';
  if (s.includes('green') || s.includes('зелен')) return 'greenery';
  if (s.includes('util') || s.includes('коммун') || s.includes('water') || s.includes('канализ'))
    return 'utilities';
  if (s.includes('park') || s.includes('парков')) return 'parking';
  if (s.includes('vandal') || s.includes('граффити') || s.includes('ванд')) return 'vandal';
  return 'other';
}

const DISTRICT_HINTS = [
  'Медеуский',
  'Бостандыкский',
  'Алмалинский',
  'Жетысуский',
  'Ауэзовский',
  'Турксибский',
  'Алатауский',
  'Наурызбайский',
];

function extractDistrict(address = '') {
  const lower = toLower(address);
  return (
    DISTRICT_HINTS.find((n) => {
      const base = toLower(n).replace('ский', '').replace('ский', '');
      return lower.includes(base);
    }) || null
  );
}

function daysBetween(d1, d2) {
  return Math.abs(d2 - d1) / 86400000;
}

/* ------------------------------------------------------------------ */
/*  Statistical analysis                                               */
/* ------------------------------------------------------------------ */

function analyzeWeeklyPattern(reports) {
  const dayCounts = new Array(7).fill(0);
  for (const r of reports) {
    if (!r.created_at) continue;
    dayCounts[new Date(r.created_at).getDay()] += 1;
  }
  const total = dayCounts.reduce((a, b) => a + b, 0) || 1;
  const avg = total / 7;

  return dayCounts.map((count, idx) => ({
    day: DAY_NAMES_RU[idx],
    day_index: idx,
    count,
    share: Math.round((count / total) * 100),
    above_average: count > avg * 1.15,
  }));
}

function analyzeTypeTrends(reports) {
  const now = Date.now();
  const recent = []; // last 14 days
  const previous = []; // 15-28 days ago

  for (const r of reports) {
    if (!r.created_at) continue;
    const age = daysBetween(new Date(r.created_at).getTime(), now);
    if (age <= 14) recent.push(r);
    else if (age <= 28) previous.push(r);
  }

  const recentByType = {};
  const prevByType = {};

  for (const r of recent) {
    const t = normalizeType(r.category ?? r.type);
    recentByType[t] = (recentByType[t] || 0) + 1;
  }
  for (const r of previous) {
    const t = normalizeType(r.category ?? r.type);
    prevByType[t] = (prevByType[t] || 0) + 1;
  }

  const allTypes = new Set([...Object.keys(recentByType), ...Object.keys(prevByType)]);
  const trends = [];

  for (const type of allTypes) {
    const curr = recentByType[type] || 0;
    const prev = prevByType[type] || 0;
    const change = prev > 0 ? Math.round(((curr - prev) / prev) * 100) : curr > 0 ? 100 : 0;
    let trend = 'stable';
    if (change > 20) trend = 'growing';
    else if (change < -20) trend = 'declining';

    trends.push({
      type,
      label: TYPE_LABELS[type] || type,
      recent_count: curr,
      previous_count: prev,
      change_percent: change,
      trend,
    });
  }

  return trends.sort((a, b) => b.recent_count - a.recent_count);
}

function analyzeDistrictRisk(reports) {
  const now = Date.now();
  const districtData = {};

  for (const r of reports) {
    const district = extractDistrict(r.address);
    if (!district) continue;

    if (!districtData[district]) {
      districtData[district] = { total: 0, open: 0, critical: 0, avg_age_days: 0, ages: [] };
    }

    const d = districtData[district];
    d.total += 1;

    const status = toLower(r.status);
    if (!['resolved', 'verified', 'rejected'].includes(status)) {
      d.open += 1;
      if (r.created_at) {
        d.ages.push(daysBetween(new Date(r.created_at).getTime(), now));
      }
    }

    const sev = toLower(r.severity);
    if (sev.includes('крит') || sev === 'critical') d.critical += 1;
  }

  return Object.entries(districtData)
    .map(([district, d]) => {
      const avgAge =
        d.ages.length > 0 ? Math.round(d.ages.reduce((a, b) => a + b, 0) / d.ages.length) : 0;

      // Risk score: weighted combination
      const riskScore = Math.min(100, Math.round(d.open * 3 + d.critical * 10 + avgAge * 2));

      return {
        district,
        total: d.total,
        open: d.open,
        critical: d.critical,
        avg_open_age_days: avgAge,
        risk_score: riskScore,
        risk_level: riskScore >= 70 ? 'high' : riskScore >= 40 ? 'medium' : 'low',
      };
    })
    .sort((a, b) => b.risk_score - a.risk_score);
}

function analyzeResolutionVelocity(reports) {
  const resolved = reports.filter(
    (r) => ['resolved', 'verified'].includes(toLower(r.status)) && r.created_at && r.updated_at,
  );

  if (resolved.length === 0) {
    return { avg_hours: 0, median_hours: 0, sla_72h_percent: 0, trend: 'no_data' };
  }

  const hours = resolved
    .map((r) => (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) / 3600000)
    .sort((a, b) => a - b);

  const avg = Math.round(hours.reduce((a, b) => a + b, 0) / hours.length);
  const median = Math.round(hours[Math.floor(hours.length / 2)]);
  const sla72 = Math.round((hours.filter((h) => h <= 72).length / hours.length) * 100);

  // Compare recent vs older resolution speed
  const now = Date.now();
  const recentResolved = resolved.filter(
    (r) => daysBetween(new Date(r.updated_at).getTime(), now) <= 14,
  );
  const olderResolved = resolved.filter((r) => {
    const age = daysBetween(new Date(r.updated_at).getTime(), now);
    return age > 14 && age <= 28;
  });

  let velocityTrend = 'stable';
  if (recentResolved.length >= 3 && olderResolved.length >= 3) {
    const recentAvg =
      recentResolved.reduce(
        (sum, r) =>
          sum + (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) / 3600000,
        0,
      ) / recentResolved.length;
    const olderAvg =
      olderResolved.reduce(
        (sum, r) =>
          sum + (new Date(r.updated_at).getTime() - new Date(r.created_at).getTime()) / 3600000,
        0,
      ) / olderResolved.length;

    if (recentAvg < olderAvg * 0.8) velocityTrend = 'improving';
    else if (recentAvg > olderAvg * 1.2) velocityTrend = 'slowing';
  }

  return {
    avg_hours: avg,
    median_hours: median,
    sla_72h_percent: sla72,
    resolved_count: resolved.length,
    trend: velocityTrend,
  };
}

function buildSeasonalHints() {
  const month = new Date().getMonth(); // 0-11
  const hints = [];

  // Almaty-specific seasonal patterns
  if (month >= 2 && month <= 4) {
    // March-May: spring thaw
    hints.push({
      factor: 'spring_thaw',
      description:
        'Весенний сход снега: ожидается рост обращений по дорогам (ямы, выбоины) и коммуникациям (прорывы труб)',
      affected_types: ['road', 'utilities'],
      risk_multiplier: 1.5,
    });
  }
  if (month >= 5 && month <= 7) {
    // June-August: summer heat
    hints.push({
      factor: 'summer_heat',
      description:
        'Летняя жара: рост обращений по озеленению (полив) и коммуникациям (водоснабжение)',
      affected_types: ['greenery', 'utilities'],
      risk_multiplier: 1.3,
    });
  }
  if (month >= 8 && month <= 10) {
    // September-November: autumn rains
    hints.push({
      factor: 'autumn_rains',
      description: 'Осенние дожди: рост обращений по освещению и дорогам',
      affected_types: ['lighting', 'road'],
      risk_multiplier: 1.2,
    });
  }
  if (month >= 10 || month <= 1) {
    // November-February: winter
    hints.push({
      factor: 'winter_cold',
      description:
        'Зимний период: всплеск коммунальных аварий (отопление, трубы), проблемы с освещением',
      affected_types: ['utilities', 'lighting'],
      risk_multiplier: 1.6,
    });
  }

  return hints;
}

/* ------------------------------------------------------------------ */
/*  Main prediction builder                                            */
/* ------------------------------------------------------------------ */

export function buildStatisticalPredictions(reports = []) {
  const weeklyPattern = analyzeWeeklyPattern(reports);
  const typeTrends = analyzeTypeTrends(reports);
  const districtRisk = analyzeDistrictRisk(reports);
  const resolutionVelocity = analyzeResolutionVelocity(reports);
  const seasonalHints = buildSeasonalHints();

  // Peak days
  const peakDays = weeklyPattern.filter((d) => d.above_average).map((d) => d.day);

  // Growing problem types
  const growingTypes = typeTrends.filter((t) => t.trend === 'growing').map((t) => t.label);

  // High-risk districts
  const highRiskDistricts = districtRisk
    .filter((d) => d.risk_level === 'high')
    .map((d) => d.district);

  // Next week forecast: estimate based on trends
  const recentWeekly = reports.filter((r) => {
    if (!r.created_at) return false;
    return daysBetween(new Date(r.created_at).getTime(), Date.now()) <= 7;
  }).length;

  const prevWeekly = reports.filter((r) => {
    if (!r.created_at) return false;
    const age = daysBetween(new Date(r.created_at).getTime(), Date.now());
    return age > 7 && age <= 14;
  }).length;

  const weeklyGrowthRate = prevWeekly > 0 ? (recentWeekly - prevWeekly) / prevWeekly : 0;
  const forecastNextWeek = Math.max(0, Math.round(recentWeekly * (1 + weeklyGrowthRate * 0.7)));

  return {
    generated_at: new Date().toISOString(),
    data_points: reports.length,
    weekly_pattern: weeklyPattern,
    type_trends: typeTrends,
    district_risk: districtRisk,
    resolution_velocity: resolutionVelocity,
    seasonal_hints: seasonalHints,
    summary: {
      peak_days: peakDays,
      growing_types: growingTypes,
      high_risk_districts: highRiskDistricts,
      forecast_next_week: forecastNextWeek,
      current_week_count: recentWeekly,
      previous_week_count: prevWeekly,
      weekly_change_percent: Math.round(weeklyGrowthRate * 100),
    },
  };
}

/* ------------------------------------------------------------------ */
/*  LLM-powered narrative forecast                                     */
/* ------------------------------------------------------------------ */

export async function generateAiForecast(predictions) {
  if (!isConfigured()) {
    return {
      narrative: 'AI-прогноз недоступен: LLM не настроен.',
      recommendations: [],
    };
  }

  const { summary, type_trends, district_risk, resolution_velocity, seasonal_hints } = predictions;

  const dataContext = `
СТАТИСТИКА ЗА ПОСЛЕДНИЕ 2 НЕДЕЛИ:
- Обращений за текущую неделю: ${summary.current_week_count}
- Обращений за прошлую неделю: ${summary.previous_week_count}
- Изменение: ${summary.weekly_change_percent > 0 ? '+' : ''}${summary.weekly_change_percent}%
- Прогноз на следующую неделю: ~${summary.forecast_next_week} обращений
- Пиковые дни: ${summary.peak_days.join(', ') || 'нет выраженных'}
- Растущие категории: ${summary.growing_types.join(', ') || 'нет'}
- Районы высокого риска: ${summary.high_risk_districts.join(', ') || 'нет'}

ТРЕНДЫ ПО ТИПАМ:
${type_trends
  .slice(0, 6)
  .map(
    (t) =>
      `- ${t.label}: ${t.recent_count} (было ${t.previous_count}, ${t.change_percent > 0 ? '+' : ''}${t.change_percent}%) → ${t.trend}`,
  )
  .join('\n')}

РАЙОНЫ (топ-5 по риску):
${district_risk
  .slice(0, 5)
  .map(
    (d) =>
      `- ${d.district}: ${d.open} открытых, ${d.critical} критических, средний возраст ${d.avg_open_age_days} дн., риск: ${d.risk_score}/100`,
  )
  .join('\n')}

СКОРОСТЬ РЕШЕНИЯ:
- Среднее время: ${resolution_velocity.avg_hours} ч
- Медиана: ${resolution_velocity.median_hours} ч
- SLA (72ч): ${resolution_velocity.sla_72h_percent}%
- Тренд: ${resolution_velocity.trend}

СЕЗОННЫЕ ФАКТОРЫ:
${seasonal_hints.map((h) => `- ${h.description}`).join('\n') || '- нет активных факторов'}
`.trim();

  const systemPrompt = `Ты — AI-аналитик городской инфраструктуры Алматы в системе CityEye.
Твоя задача: составить краткий прогноз и рекомендации для акимата на основе данных.
Пиши на русском, кратко, конкретно. Используй цифры из данных.`;

  const userPrompt = `На основе данных ниже составь:
1. ПРОГНОЗ — краткий абзац (3-5 предложений) о том, что ожидается на следующей неделе
2. РЕКОМЕНДАЦИИ — 3-5 конкретных действий для акимата

${dataContext}

Верни ТОЛЬКО JSON:
{"narrative":"текст прогноза","recommendations":["рекомендация 1","рекомендация 2","рекомендация 3"]}`;

  try {
    const raw = await chatCompletion({ system: systemPrompt, user: userPrompt });
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      return {
        narrative: String(parsed.narrative || '').slice(0, 1500),
        recommendations: Array.isArray(parsed.recommendations)
          ? parsed.recommendations.map((r) => String(r).slice(0, 300)).slice(0, 7)
          : [],
      };
    }
  } catch (err) {
    console.warn('AI forecast generation failed:', err.message);
  }

  // Fallback: rule-based narrative
  const parts = [];
  if (summary.weekly_change_percent > 10) {
    parts.push(
      `Количество обращений растёт (+${summary.weekly_change_percent}%). Ожидается ~${summary.forecast_next_week} обращений на следующей неделе.`,
    );
  } else if (summary.weekly_change_percent < -10) {
    parts.push(
      `Количество обращений снижается (${summary.weekly_change_percent}%). Прогноз: ~${summary.forecast_next_week} на следующую неделю.`,
    );
  } else {
    parts.push(`Поток обращений стабилен (~${summary.forecast_next_week} на следующую неделю).`);
  }
  if (summary.growing_types.length > 0) {
    parts.push(`Растут категории: ${summary.growing_types.join(', ')}.`);
  }
  if (summary.high_risk_districts.length > 0) {
    parts.push(`Районы повышенного риска: ${summary.high_risk_districts.join(', ')}.`);
  }

  return {
    narrative: parts.join(' '),
    recommendations: [
      ...(summary.growing_types.length > 0
        ? [`Усилить контроль по категориям: ${summary.growing_types.join(', ')}`]
        : []),
      ...(summary.high_risk_districts.length > 0
        ? [`Направить дополнительные бригады в: ${summary.high_risk_districts.join(', ')}`]
        : []),
      ...(resolution_velocity.trend === 'slowing'
        ? ['Скорость решения падает — пересмотреть распределение задач']
        : []),
    ],
  };
}
