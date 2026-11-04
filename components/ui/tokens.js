import {
  Car,
  Construction,
  Droplets,
  Hammer,
  Layers,
  Lightbulb,
  TreePine,
  Trash2,
} from 'lucide-react';

export const SEVERITY_TONES = {
  critical: { label: 'Критично', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  high: { label: 'Высокий', color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  medium: { label: 'Средний', color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  low: { label: 'Низкий', color: '#475569', bg: '#f8fafc', border: '#e2e8f0' },
};

const SEVERITY_ALIASES = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  критично: 'critical',
  высоко: 'high',
  средне: 'medium',
  низко: 'low',
};

export function normalizeSeverity(value) {
  if (!value) return null;
  return SEVERITY_ALIASES[String(value).trim().toLowerCase()] || null;
}

export function severityTone(value) {
  return SEVERITY_TONES[normalizeSeverity(value)] || SEVERITY_TONES.low;
}

export const STATUS_TONES = {
  new: { label: 'Новое', color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  in_progress: { label: 'В работе', color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  waiting_partner: { label: 'Ждёт партнёра', color: '#6d28d9', bg: '#f5f3ff', border: '#ddd6fe' },
  resolved: { label: 'Решено', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
  verified: { label: 'Подтверждено', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
  rejected: { label: 'Отклонено', color: '#475569', bg: '#f8fafc', border: '#e2e8f0' },
};

export function statusTone(status) {
  return STATUS_TONES[status] || STATUS_TONES.new;
}

export const ROUTE_TONES = {
  government: { label: 'Акимат', color: '#0b4ea2', bg: '#eef4fc', border: '#c7dbf5' },
  business: { label: 'Подрядчик', color: '#0f766e', bg: '#f0fdfa', border: '#99f6e4' },
  shared: { label: 'Совместно', color: '#a16207', bg: '#fefce8', border: '#fde68a' },
};

export function routeTone(route) {
  return ROUTE_TONES[route] || ROUTE_TONES.government;
}

export const CATEGORY_META = {
  road: { label: 'Дороги', short: 'Дороги', color: '#dc2626', icon: Construction },
  lighting: { label: 'Освещение', short: 'Освещение', color: '#d97706', icon: Lightbulb },
  utilities: { label: 'Коммуналка', short: 'Коммуналка', color: '#0891b2', icon: Droplets },
  greenery: { label: 'Благоустройство', short: 'Благо-во', color: '#16a34a', icon: TreePine },
  waste: { label: 'Санитария', short: 'Санитария', color: '#65a30d', icon: Trash2 },
  parking: { label: 'Парковка', short: 'Парковка', color: '#0b4ea2', icon: Car },
  vandal: { label: 'Вандализм', short: 'Вандализм', color: '#db2777', icon: Hammer },
  other: { label: 'Прочее', short: 'Прочее', color: '#64748b', icon: Layers },
};

const CATEGORY_ALIASES = {
  road: 'road',
  roads: 'road',
  lighting: 'lighting',
  light: 'lighting',
  utilities: 'utilities',
  utility: 'utilities',
  greenery: 'greenery',
  green: 'greenery',
  waste: 'waste',
  trash: 'waste',
  parking: 'parking',
  vandal: 'vandal',
  vandalism: 'vandal',
  other: 'other',
};

export const CATEGORY_ORDER = [
  'road',
  'lighting',
  'utilities',
  'greenery',
  'waste',
  'parking',
  'vandal',
  'other',
];

export function normalizeCategory(value) {
  if (!value) return 'other';
  return CATEGORY_ALIASES[String(value).trim().toLowerCase()] || 'other';
}

export function categoryMeta(value) {
  return CATEGORY_META[normalizeCategory(value)];
}
