// Цвета контейнеров и задач (как списки в «Напоминаниях» iPhone, но спокойнее).
export const COLORS = [
  { key: 'blue', label: 'Синий', hex: '#2D6BCF' },
  { key: 'red', label: 'Красный', hex: '#E0484F' },
  { key: 'orange', label: 'Оранжевый', hex: '#EE8A2D' },
  { key: 'yellow', label: 'Жёлтый', hex: '#D9A800' },
  { key: 'green', label: 'Зелёный', hex: '#2E9E6A' },
  { key: 'teal', label: 'Бирюзовый', hex: '#16A0A6' },
  { key: 'purple', label: 'Фиолетовый', hex: '#8E5BC2' },
  { key: 'pink', label: 'Розовый', hex: '#D64A98' },
  { key: 'brown', label: 'Коричневый', hex: '#A2774F' },
  { key: 'graphite', label: 'Графит', hex: '#6B7685' },
] as const;

export type ColorKey = (typeof COLORS)[number]['key'];

/** Цвета для автоматического выбора: без красного — им помечены просрочки. Красный можно выбрать вручную. */
export const AUTO_COLORS = COLORS.filter((c) => c.key !== 'red');

export const isColorKey = (k: unknown): k is ColorKey => COLORS.some((c) => c.key === k);

export const colorHex = (k: string | null | undefined) => COLORS.find((c) => c.key === k)?.hex ?? COLORS[0].hex;

export const colorLabel = (k: string | null | undefined) => COLORS.find((c) => c.key === k)?.label ?? COLORS[0].label;

/** Цвет по умолчанию для старых контейнеров без цвета: постоянный для одного и того же id на всех устройствах. */
export function defaultColorFor(id: string): ColorKey {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AUTO_COLORS[h % AUTO_COLORS.length].key;
}

/** Время напоминания по умолчанию (ТЗ 14.1). */
export const DEFAULT_REMIND_TIME = '11:00';
