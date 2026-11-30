// Даты храним как 'YYYY-MM-DD' в местном времени устройства.

const pad = (n: number) => String(n).padStart(2, '0');

export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toISO(new Date());

export const addDays = (iso: string, days: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  return toISO(new Date(y, m - 1, d + days));
};

export const fmtDate = (iso?: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
};

export const fmtShort = (iso?: string | null) => {
  if (!iso) return '';
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
};

export const fmtDateTime = (ts: number) => {
  const d = new Date(ts);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const fmtMoney = (n?: number | null) =>
  n == null || Number.isNaN(n) ? '' : new Intl.NumberFormat('ru-RU').format(n);

/**
 * Разбор суммы, введённой как угодно: «4 500», «4500,50», «1.234,56», «4,500.50».
 * Пробелы (в т.ч. неразрывные) убираются. Если есть и точка, и запятая — дробная часть после последнего
 * из этих знаков. Один знак с ровно тремя цифрами после него («4,500», «12.000») — разделитель тысяч.
 * Возвращает null для пустого ввода и undefined, если это не число: непустой ввод никогда не становится «пусто».
 */
export const parseMoney = (s: string): number | null | undefined => {
  const raw = s.replace(/[\s\u00A0\u202F\u2009']/g, '');
  if (!raw) return null;
  let clean = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(clean)) return undefined;
  const dot = clean.lastIndexOf('.');
  const comma = clean.lastIndexOf(',');
  if (dot >= 0 && comma >= 0) {
    const dec = dot > comma ? '.' : ',';
    const group = dec === '.' ? ',' : '.';
    clean = clean.split(group).join('').replace(dec, '.');
  } else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? '.' : ',';
    const parts = clean.split(sep);
    const thousands = parts.length > 2 || (parts[1].length === 3 && /^[1-9]\d{0,2}$/.test(parts[0]));
    clean = thousands ? parts.join('') : `${parts[0]}.${parts[1]}`;
  }
  if (!/^\d*\.?\d*$/.test(clean) || !/\d/.test(clean)) return undefined;
  const n = Number(clean);
  return Number.isFinite(n) ? n : undefined;
};
