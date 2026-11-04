/**
 * ExplainabilityCard – visual breakdown of WHY the AI made its decision.
 */

const ROUTE_LABELS = {
  government: 'Акимат',
  business: 'Подрядчик',
  shared: 'Совместный',
};

function FactorRow({ name, present, weight }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-slate-100 last:border-0">
      <div className="flex items-center gap-2">
        <span
          className={`w-5 h-5 rounded-md flex items-center justify-center text-xs font-bold ${present ? 'bg-green-100 text-green-600' : 'bg-slate-100 text-slate-400'}`}
        >
          {present ? '\u2713' : '\u2014'}
        </span>
        <span
          className={`text-[13px] font-medium ${present ? 'text-slate-900' : 'text-slate-400'}`}
        >
          {name}
        </span>
      </div>
      <span
        className={`text-xs font-bold min-w-[45px] text-right ${present ? 'text-green-600' : 'text-slate-300'}`}
      >
        {present ? `+${weight}%` : '0%'}
      </span>
    </div>
  );
}

function PipelineStep({ step }) {
  const icons = {
    input_ocr: '\uD83D\uDCF7',
    classify: '\uD83E\uDDE0',
    embed: '\uD83D\uDD17',
    dedup: '\uD83D\uDD0D',
    route: '\u2192',
    score: '\uD83C\uDFAF',
    explain: '\uD83D\uDCA1',
    total: '\u23F1',
  };

  return (
    <div className="flex items-center gap-2 py-1 text-xs">
      <span className="w-5 text-center">{icons[step.step] || '\u25CF'}</span>
      <span className="text-slate-600 flex-1 font-medium">{step.step}</span>
      {step.result && (
        <span className="text-indigo-500 font-semibold text-[11px]">{step.result}</span>
      )}
      {step.latency_ms != null && (
        <span className="text-slate-400 text-[11px] min-w-[50px] text-right">
          {step.latency_ms}ms
        </span>
      )}
    </div>
  );
}

const STREET_CATEGORY_LABELS = {
  A: 'магистральная (А)',
  B: 'городская (Б)',
  local: 'местная / дворовая',
};

function AlmatyContextBlock({ ctx }) {
  if (!ctx) return null;
  const hotMark = ctx.is_seasonally_hot ? ' \u{1F525}' : '';
  return (
    <div className="bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-200 rounded-[10px] px-3 py-2.5 mb-3 text-[12px]">
      <div className="text-[10px] font-extrabold text-indigo-600 uppercase tracking-wider mb-1.5">
        База знаний акимата Алматы{hotMark}
      </div>
      <div className="space-y-1 text-slate-700">
        <div>
          <span className="font-bold">Район:</span> {ctx.district}
        </div>
        {ctx.district_akim && (
          <div className="text-slate-500">
            {ctx.district_akim}
            {ctx.district_phone ? ` \u00B7 ${ctx.district_phone}` : ''}
          </div>
        )}
        <div>
          <span className="font-bold">Улица:</span>{' '}
          {ctx.street_category_label || STREET_CATEGORY_LABELS[ctx.street_category] || '—'}
        </div>
        <div>
          <span className="font-bold">Исполнитель:</span> {ctx.primary_department}
          {ctx.primary_department_phone ? ` \u00B7 ${ctx.primary_department_phone}` : ''}
        </div>
        {ctx.sla_hours != null && (
          <div>
            <span className="font-bold">SLA:</span> {ctx.sla_hours} ч по нормативу
          </div>
        )}
        {ctx.seasonal_context && (
          <div className="text-slate-500 italic mt-1 leading-relaxed">{ctx.seasonal_context}</div>
        )}
      </div>
    </div>
  );
}

function CaseHistoryBlock({ history }) {
  if (!history || !history.count) return null;
  const contradicts = history.contradicts_kb;
  const chronic = history.chronic_backlog;
  const accent =
    chronic || contradicts
      ? 'from-amber-50 to-rose-50 border-amber-300'
      : 'from-emerald-50 to-teal-50 border-emerald-200';
  return (
    <div
      className={`bg-gradient-to-br ${accent} border rounded-[10px] px-3 py-2.5 mb-3 text-[12px]`}
    >
      <div className="text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
        Историческая память · {history.count} похожих закрытых кейсов
      </div>
      <div className="space-y-1 text-slate-700">
        {history.median_hours != null && (
          <div>
            <span className="font-bold">Фактический срок:</span> медиана{' '}
            {history.median_hours.toFixed(1)} ч
            {history.p75_hours != null && (
              <span className="text-slate-500"> · p75 {history.p75_hours.toFixed(1)} ч</span>
            )}
          </div>
        )}
        {history.empirical_dept && (
          <div>
            <span className="font-bold">Кто обычно закрывает:</span> {history.empirical_dept}
            <span className="text-slate-500">
              {' '}
              · согласие {(history.dept_agreement * 100).toFixed(0)}%
            </span>
          </div>
        )}
        {history.empirical_org && history.org_agreement >= 0.5 && (
          <div>
            <span className="font-bold">Подрядчик:</span> {history.empirical_org}
          </div>
        )}
        {contradicts && (
          <div className="mt-1 px-2 py-1 bg-amber-100 border border-amber-300 rounded text-amber-900 font-bold">
            \u26A0 История противоречит нормативу KB — проверьте назначение
          </div>
        )}
        {chronic && (
          <div className="mt-1 px-2 py-1 bg-rose-100 border border-rose-300 rounded text-rose-900 font-bold">
            \u26A0 Хронический backlog: +5 к приоритету
          </div>
        )}
        {history.examples?.length > 0 && (
          <details className="mt-1.5 cursor-pointer">
            <summary className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">
              Примеры ({history.examples.length})
            </summary>
            <ul className="mt-1 space-y-0.5 text-[11px] text-slate-600 pl-3">
              {history.examples.map((ex, i) => (
                <li key={i}>
                  {ex.address || '—'} · {ex.hours?.toFixed(1) ?? '—'}ч · {ex.dept || '—'}
                  {ex.similarity != null && (
                    <span className="text-slate-400">
                      {' '}
                      · sim {(ex.similarity * 100).toFixed(0)}%
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

function ConfidenceBreakdown({ confidence }) {
  if (!confidence || !Array.isArray(confidence.factors)) return null;
  const pct = Math.round((confidence.score ?? 0) * 100);
  const labelTone =
    confidence.label === 'certain'
      ? 'bg-green-50 border-green-300 text-green-700'
      : confidence.label === 'probable'
        ? 'bg-blue-50 border-blue-300 text-blue-700'
        : 'bg-amber-50 border-amber-300 text-amber-700';
  const labelText =
    { certain: 'Уверен', probable: 'Вероятно', uncertain: 'Сомневается' }[confidence.label] ||
    confidence.label;

  const sorted = [...confidence.factors].sort(
    (a, b) => Math.abs(b.contribution) - Math.abs(a.contribution),
  );
  const maxAbs = Math.max(0.01, ...sorted.map((f) => Math.abs(f.contribution)));

  return (
    <div className="mb-3.5">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[10px] font-extrabold text-indigo-500 uppercase tracking-wider">
          Калиброванная уверенность
        </div>
        <div className={`border rounded-md px-2 py-0.5 text-[11px] font-extrabold ${labelTone}`}>
          {labelText} · {pct}%
        </div>
      </div>
      <div className="space-y-1">
        {sorted.map((f, i) => {
          const positive = f.contribution >= 0;
          const widthPct = (Math.abs(f.contribution) / maxAbs) * 100;
          return (
            <div key={i} className="text-[12px]">
              <div className="flex justify-between items-baseline mb-0.5">
                <span className="text-slate-700 font-medium">{f.reason}</span>
                <span
                  className={`font-bold tabular-nums ${positive ? 'text-emerald-600' : 'text-rose-600'}`}
                >
                  {positive ? '+' : ''}
                  {(f.contribution * 100).toFixed(1)}%
                </span>
              </div>
              <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden flex">
                {!positive && <div className="flex-1" />}
                <div
                  className={`h-full ${positive ? 'bg-emerald-400' : 'bg-rose-400'}`}
                  style={{ width: `${widthPct / 2}%` }}
                />
                {positive && <div className="flex-1" />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ConfidenceBanner({ confidence }) {
  if (!confidence?.needs_clarification || !confidence.clarification_prompt) return null;
  return (
    <div className="bg-amber-50 border-2 border-amber-400 rounded-[12px] px-4 py-3 mb-3 flex items-start gap-3">
      <span className="text-xl leading-none">&#9888;</span>
      <div>
        <div className="text-[11px] font-extrabold text-amber-700 uppercase tracking-wider mb-1">
          Нужна проверка сотрудником
        </div>
        <div className="text-[13px] text-amber-900 leading-relaxed">
          {confidence.clarification_prompt}
        </div>
      </div>
    </div>
  );
}

export function ExplainabilityCard({
  explainability,
  pipelineTrace,
  almatyContext,
  caseHistory,
  confidence,
}) {
  if (!explainability) return null;

  const {
    confidence_score = 0,
    confidence_factors = [],
    priority_factors = [],
    routing_reasoning = '',
    rule_route = '',
    ai_route = '',
    ai_rule_agreement = false,
    rag_used = false,
    similar_count = 0,
    ocr_text = null,
  } = explainability;

  const confidenceColor =
    confidence_score >= 70
      ? 'text-green-600'
      : confidence_score >= 40
        ? 'text-blue-600'
        : 'text-amber-500';
  const confidenceBg =
    confidence_score >= 70
      ? 'bg-green-50 border-green-200'
      : confidence_score >= 40
        ? 'bg-blue-50 border-blue-200'
        : 'bg-amber-50 border-amber-200';

  return (
    <div className="bg-white border border-slate-200 rounded-[14px] p-4 mt-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-3.5">
        <div>
          <div className="text-[10px] font-extrabold text-indigo-500 uppercase tracking-wider mb-0.5">
            Обоснование
          </div>
          <div className="text-sm font-bold text-slate-900">Почему предложено так</div>
        </div>
        <div
          className={`${confidenceBg} border-[1.5px] rounded-[10px] px-3 py-1.5 text-lg font-extrabold ${confidenceColor}`}
        >
          {confidence_score}%
        </div>
      </div>

      {/* Calibrated confidence (preferred, if pipeline emitted it) */}
      {confidence?.factors ? (
        <ConfidenceBreakdown confidence={confidence} />
      ) : (
        <div className="mb-3.5">
          {confidence_factors.map((f, i) => (
            <FactorRow key={i} name={f.name} present={f.present} weight={f.weight} />
          ))}
          <div className="flex justify-between items-center pt-2 mt-1 border-t-2 border-slate-200">
            <span className="text-[13px] font-bold text-slate-900">Итоговая уверенность</span>
            <span className={`text-sm font-extrabold ${confidenceColor}`}>{confidence_score}%</span>
          </div>
        </div>
      )}

      {/* Almaty KB context */}
      <AlmatyContextBlock ctx={almatyContext} />

      {/* Historical case memory */}
      <CaseHistoryBlock history={caseHistory} />

      {/* Route agreement */}
      <div
        className={`rounded-[10px] px-3 py-2.5 mb-3 text-[13px] ${ai_rule_agreement ? 'bg-green-50 border border-green-300' : 'bg-amber-50 border border-amber-300'}`}
      >
        <div className="font-bold text-slate-900 mb-1">
          {ai_rule_agreement
            ? '\u2713 Подсказка и правила согласны'
            : '\u26A0 Подсказка и правила расходятся'}
        </div>
        <div className="text-slate-600 leading-relaxed">
          Предложенный маршрут: <strong>{ROUTE_LABELS[ai_route] || ai_route}</strong>
          {' \u00B7 '}
          Правила: <strong>{ROUTE_LABELS[rule_route] || rule_route}</strong>
          {routing_reasoning && (
            <div className="mt-1 italic text-slate-500">{routing_reasoning}</div>
          )}
        </div>
      </div>

      {/* RAG indicator */}
      {rag_used && (
        <div className="bg-green-50 border border-green-300 rounded-[10px] px-3 py-2 mb-3 text-xs text-green-800 font-semibold flex items-center gap-1.5">
          <span className="text-sm">&#128218;</span>
          Маршрутизация усилена через RAG (Knowledge Base акимата)
        </div>
      )}

      {/* Duplicate signal */}
      {similar_count > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-[10px] px-3 py-2 mb-3 text-xs text-red-600 font-semibold">
          \u26A0 Найдено {similar_count} похожих кейсов в радиусе 200м — возможный дубликат
        </div>
      )}

      {/* OCR result */}
      {ocr_text && (
        <div className="bg-slate-50 border border-slate-200 rounded-[10px] px-3 py-2 mb-3 text-xs">
          <div className="font-bold text-slate-500 mb-1 text-[10px] uppercase tracking-wide">
            OCR с фото
          </div>
          <div className="text-slate-900 leading-relaxed">
            {ocr_text.slice(0, 200)}
            {ocr_text.length > 200 ? '...' : ''}
          </div>
        </div>
      )}

      {/* Priority factors */}
      {priority_factors.length > 0 && (
        <div className="mb-3">
          <div className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-2">
            Факторы приоритета
          </div>
          <div className="flex gap-1.5 flex-wrap">
            {priority_factors.map((f, i) => (
              <div
                key={i}
                className={`rounded-lg px-2 py-1 text-[11px] border ${f.contribution > 0.1 ? 'bg-indigo-50 border-indigo-200' : 'bg-slate-50 border-slate-200'}`}
              >
                <span className="text-slate-500">{f.name}</span>
                <span className="text-indigo-500 font-bold ml-1">
                  {(f.contribution * 100).toFixed(0)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pipeline trace */}
      {pipelineTrace && pipelineTrace.length > 0 && (
        <div>
          <div className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1.5">
            Ход обработки
          </div>
          <div className="bg-slate-50 rounded-[10px] px-3 py-2 border border-slate-200">
            {pipelineTrace.map((step, i) => (
              <PipelineStep key={i} step={step} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
