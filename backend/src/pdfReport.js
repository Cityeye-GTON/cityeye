/**
 * PDF Report Generator for Akimat.
 *
 * Generates a structured PDF report containing:
 *   - Header with title, date range, generation time
 *   - Summary statistics (total, open, resolved, SLA)
 *   - Type breakdown table
 *   - District breakdown table
 *   - Severity distribution
 *   - Resolution velocity stats
 *   - AI predictions & recommendations
 *   - Footer
 *
 * Uses pdfmake (pure JS, no native deps — Vercel-compatible).
 */

import path from 'path';

/* ------------------------------------------------------------------ */
/*  Lazy pdfmake loading                                               */
/*  (pdfmake is CJS + loads fonts at init; defer to request time)      */
/* ------------------------------------------------------------------ */

let _printer = null;

async function getPrinter() {
  if (_printer) return _printer;

  // Dynamic import so Next's build-time "collecting page data" doesn't evaluate it
  const mod = await import('pdfmake/js/Printer.js');
  const PdfPrinter = mod.default?.default ?? mod.default ?? mod;

  const fontsDir = path.join(process.cwd(), 'node_modules', 'pdfmake', 'fonts', 'Roboto');
  const fonts = {
    Roboto: {
      normal: path.join(fontsDir, 'Roboto-Regular.ttf'),
      bold: path.join(fontsDir, 'Roboto-Medium.ttf'),
      italics: path.join(fontsDir, 'Roboto-Italic.ttf'),
      bolditalics: path.join(fontsDir, 'Roboto-MediumItalic.ttf'),
    },
  };

  _printer = new PdfPrinter(fonts);
  return _printer;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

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

const SEVERITY_LABELS = {
  critical: 'Критический',
  high: 'Высокий',
  medium: 'Средний',
  low: 'Низкий',
  resolved: 'Решён',
};

const RISK_LABELS = {
  high: 'ВЫСОКИЙ',
  medium: 'СРЕДНИЙ',
  low: 'НИЗКИЙ',
};

function formatDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatDateTime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function pct(value, total) {
  if (!total) return '0%';
  return `${Math.round((value / total) * 100)}%`;
}

/* ------------------------------------------------------------------ */
/*  Document builder                                                   */
/* ------------------------------------------------------------------ */

/**
 * Build a PDF report buffer.
 *
 * @param {{ analytics: object, predictions?: object, aiForecast?: object }} data
 * @returns {Promise<Buffer>}
 */
export async function generatePdfReport({ analytics, predictions, aiForecast }) {
  const now = new Date();
  const a = analytics || {};

  const content = [];

  // ── HEADER ──────────────────────────────────────────────────────
  content.push({
    text: 'CITYEYE — АНАЛИТИЧЕСКИЙ ОТЧЁТ',
    style: 'header',
    alignment: 'center',
  });
  content.push({
    text: `Город Алматы  |  Дата: ${formatDate(now)}  |  Сформирован: ${formatDateTime(now)}`,
    style: 'subheader',
    alignment: 'center',
    margin: [0, 0, 0, 20],
  });

  // ── SUMMARY CARDS ──────────────────────────────────────────────
  content.push({ text: '1. СВОДКА', style: 'sectionHeader' });

  const summaryTable = {
    table: {
      widths: ['*', '*', '*', '*'],
      body: [
        [
          { text: 'Всего обращений', style: 'tableHeader' },
          { text: 'Открытые', style: 'tableHeader' },
          { text: 'Решённые', style: 'tableHeader' },
          { text: 'SLA (72ч)', style: 'tableHeader' },
        ],
        [
          { text: String(a.total ?? 0), style: 'bigNumber', alignment: 'center' },
          { text: String(a.open ?? 0), style: 'bigNumber', alignment: 'center' },
          {
            text: String(a.resolvedCnt ?? a.resolved ?? 0),
            style: 'bigNumber',
            alignment: 'center',
          },
          { text: `${a.slaPercent ?? 0}%`, style: 'bigNumber', alignment: 'center' },
        ],
      ],
    },
    layout: 'lightHorizontalLines',
    margin: [0, 5, 0, 5],
  };
  content.push(summaryTable);

  // Second row of summary
  const summaryTable2 = {
    table: {
      widths: ['*', '*', '*', '*'],
      body: [
        [
          { text: 'Критические', style: 'tableHeader' },
          { text: 'В работе', style: 'tableHeader' },
          { text: 'Ожидают подрядчика', style: 'tableHeader' },
          { text: 'Ср. время решения', style: 'tableHeader' },
        ],
        [
          { text: String(a.criticalCnt ?? 0), style: 'bigNumberRed', alignment: 'center' },
          { text: String(a.inProgCnt ?? 0), style: 'bigNumber', alignment: 'center' },
          { text: String(a.waitingPartner ?? 0), style: 'bigNumber', alignment: 'center' },
          { text: `${a.avgResolveHours ?? 0} ч`, style: 'bigNumber', alignment: 'center' },
        ],
      ],
    },
    layout: 'lightHorizontalLines',
    margin: [0, 0, 0, 15],
  };
  content.push(summaryTable2);

  // ── TYPE BREAKDOWN ─────────────────────────────────────────────
  const typeBreakdown = a.typeBreakdown || a.type_breakdown || [];
  if (typeBreakdown.length > 0) {
    content.push({ text: '2. РАСПРЕДЕЛЕНИЕ ПО ТИПАМ', style: 'sectionHeader' });

    const typeRows = typeBreakdown.map((t) => [
      t.label || TYPE_LABELS[t.type] || t.type,
      String(t.total ?? 0),
      String(t.open ?? 0),
      String(t.resolved ?? 0),
      pct(t.resolved, t.total),
    ]);

    content.push({
      table: {
        headerRows: 1,
        widths: ['*', 'auto', 'auto', 'auto', 'auto'],
        body: [
          [
            { text: 'Категория', style: 'tableHeader' },
            { text: 'Всего', style: 'tableHeader' },
            { text: 'Открытые', style: 'tableHeader' },
            { text: 'Решённые', style: 'tableHeader' },
            { text: '% решения', style: 'tableHeader' },
          ],
          ...typeRows,
        ],
      },
      layout: 'lightHorizontalLines',
      margin: [0, 5, 0, 15],
    });
  }

  // ── SEVERITY BREAKDOWN ─────────────────────────────────────────
  const sevBreakdown = a.severityBreakdown || a.severity_breakdown || {};
  if (Object.keys(sevBreakdown).length > 0) {
    content.push({ text: '3. РАСПРЕДЕЛЕНИЕ ПО СЕРЬЁЗНОСТИ', style: 'sectionHeader' });

    const total = a.total || 1;
    const sevRows = Object.entries(sevBreakdown)
      .filter(([, count]) => count > 0)
      .map(([key, count]) => [SEVERITY_LABELS[key] || key, String(count), pct(count, total)]);

    content.push({
      table: {
        headerRows: 1,
        widths: ['*', 'auto', 'auto'],
        body: [
          [
            { text: 'Уровень', style: 'tableHeader' },
            { text: 'Количество', style: 'tableHeader' },
            { text: 'Доля', style: 'tableHeader' },
          ],
          ...sevRows,
        ],
      },
      layout: 'lightHorizontalLines',
      margin: [0, 5, 0, 15],
    });
  }

  // ── DISTRICT BREAKDOWN ─────────────────────────────────────────
  const districtBreakdown = a.districtBreakdown || a.district_breakdown || [];
  if (districtBreakdown.length > 0) {
    content.push({ text: '4. РЕЙТИНГ РАЙОНОВ', style: 'sectionHeader' });

    const distRows = districtBreakdown.map((d) => [
      d.district,
      String(d.total ?? 0),
      String(d.open ?? 0),
      String(d.resolved ?? 0),
      `${d.score ?? 0}%`,
    ]);

    content.push({
      table: {
        headerRows: 1,
        widths: ['*', 'auto', 'auto', 'auto', 'auto'],
        body: [
          [
            { text: 'Район', style: 'tableHeader' },
            { text: 'Всего', style: 'tableHeader' },
            { text: 'Открытые', style: 'tableHeader' },
            { text: 'Решённые', style: 'tableHeader' },
            { text: '% решения', style: 'tableHeader' },
          ],
          ...distRows,
        ],
      },
      layout: 'lightHorizontalLines',
      margin: [0, 5, 0, 15],
    });
  }

  // ── AI PREDICTIONS ─────────────────────────────────────────────
  if (predictions) {
    content.push({ text: '5. AI-ПРОГНОЗ', style: 'sectionHeader' });

    const summary = predictions.summary || {};
    const velocity = predictions.resolution_velocity || {};

    // Forecast summary
    content.push({
      table: {
        widths: ['*', '*', '*'],
        body: [
          [
            { text: 'Прогноз на неделю', style: 'tableHeader' },
            { text: 'Изменение', style: 'tableHeader' },
            { text: 'Скорость решения', style: 'tableHeader' },
          ],
          [
            {
              text: `~${summary.forecast_next_week ?? '?'} обращений`,
              alignment: 'center',
              bold: true,
            },
            {
              text: `${(summary.weekly_change_percent ?? 0) > 0 ? '+' : ''}${summary.weekly_change_percent ?? 0}%`,
              alignment: 'center',
              bold: true,
            },
            {
              text:
                velocity.trend === 'improving'
                  ? 'Ускоряется'
                  : velocity.trend === 'slowing'
                    ? 'Замедляется'
                    : 'Стабильна',
              alignment: 'center',
            },
          ],
        ],
      },
      layout: 'lightHorizontalLines',
      margin: [0, 5, 0, 10],
    });

    // District risk table
    const districtRisk = predictions.district_risk || [];
    if (districtRisk.length > 0) {
      content.push({ text: 'Риски по районам:', style: 'miniHeader', margin: [0, 5, 0, 3] });
      const riskRows = districtRisk
        .slice(0, 8)
        .map((d) => [
          d.district,
          String(d.open),
          String(d.critical),
          `${d.avg_open_age_days} дн`,
          `${d.risk_score}/100`,
          RISK_LABELS[d.risk_level] || d.risk_level,
        ]);
      content.push({
        table: {
          headerRows: 1,
          widths: ['*', 'auto', 'auto', 'auto', 'auto', 'auto'],
          body: [
            [
              { text: 'Район', style: 'tableHeader' },
              { text: 'Откр.', style: 'tableHeader' },
              { text: 'Крит.', style: 'tableHeader' },
              { text: 'Ср. возраст', style: 'tableHeader' },
              { text: 'Риск', style: 'tableHeader' },
              { text: 'Уровень', style: 'tableHeader' },
            ],
            ...riskRows,
          ],
        },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 10],
      });
    }

    // Type trends
    const typeTrends = predictions.type_trends || [];
    const activeTrends = typeTrends.filter((t) => t.trend !== 'stable');
    if (activeTrends.length > 0) {
      content.push({ text: 'Тренды по категориям:', style: 'miniHeader', margin: [0, 5, 0, 3] });
      const trendRows = activeTrends.map((t) => [
        t.label,
        String(t.recent_count),
        String(t.previous_count),
        `${t.change_percent > 0 ? '+' : ''}${t.change_percent}%`,
        t.trend === 'growing' ? 'РОСТ' : 'СПАД',
      ]);
      content.push({
        table: {
          headerRows: 1,
          widths: ['*', 'auto', 'auto', 'auto', 'auto'],
          body: [
            [
              { text: 'Категория', style: 'tableHeader' },
              { text: 'Текущая', style: 'tableHeader' },
              { text: 'Прошлая', style: 'tableHeader' },
              { text: 'Изменение', style: 'tableHeader' },
              { text: 'Тренд', style: 'tableHeader' },
            ],
            ...trendRows,
          ],
        },
        layout: 'lightHorizontalLines',
        margin: [0, 0, 0, 10],
      });
    }

    // Seasonal hints
    const seasonalHints = predictions.seasonal_hints || [];
    if (seasonalHints.length > 0) {
      content.push({ text: 'Сезонные факторы:', style: 'miniHeader', margin: [0, 5, 0, 3] });
      for (const hint of seasonalHints) {
        content.push({
          text: `  \u2022  ${hint.description}`,
          style: 'body',
          margin: [0, 0, 0, 3],
        });
      }
      content.push({ text: '', margin: [0, 0, 0, 5] });
    }
  }

  // ── AI NARRATIVE ───────────────────────────────────────────────
  if (aiForecast && aiForecast.narrative) {
    content.push({ text: '6. AI-АНАЛИТИКА', style: 'sectionHeader' });

    content.push({
      text: aiForecast.narrative,
      style: 'body',
      margin: [0, 5, 0, 10],
    });

    if (aiForecast.recommendations && aiForecast.recommendations.length > 0) {
      content.push({ text: 'Рекомендации AI:', style: 'miniHeader', margin: [0, 5, 0, 3] });
      for (const rec of aiForecast.recommendations) {
        content.push({
          text: `  \u2022  ${rec}`,
          style: 'body',
          margin: [0, 0, 0, 3],
        });
      }
    }
  }

  // ── FOOTER ─────────────────────────────────────────────────────
  content.push({ text: '', margin: [0, 0, 0, 20] });
  content.push({
    canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.5, lineColor: '#999' }],
  });
  content.push({
    text: `CityEye AI Platform  |  Отчёт сгенерирован автоматически  |  ${formatDateTime(now)}`,
    style: 'footer',
    alignment: 'center',
    margin: [0, 10, 0, 0],
  });

  // ── DOCUMENT DEFINITION ────────────────────────────────────────
  const docDefinition = {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 40],
    content,
    styles: {
      header: { fontSize: 18, bold: true, color: '#1a1a2e', margin: [0, 0, 0, 5] },
      subheader: { fontSize: 10, color: '#666', margin: [0, 0, 0, 5] },
      sectionHeader: { fontSize: 13, bold: true, color: '#1a1a2e', margin: [0, 10, 0, 5] },
      miniHeader: { fontSize: 10, bold: true, color: '#333' },
      tableHeader: { fontSize: 9, bold: true, color: '#444', fillColor: '#f0f0f0' },
      bigNumber: { fontSize: 16, bold: true, color: '#1a1a2e' },
      bigNumberRed: { fontSize: 16, bold: true, color: '#dc2626' },
      body: { fontSize: 10, color: '#333', lineHeight: 1.4 },
      footer: { fontSize: 8, color: '#999' },
    },
    defaultStyle: {
      font: 'Roboto',
      fontSize: 10,
    },
  };

  // ── GENERATE BUFFER ────────────────────────────────────────────
  const printer = await getPrinter();
  return new Promise((resolve, reject) => {
    const doc = printer.createPdfKitDocument(docDefinition);
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
