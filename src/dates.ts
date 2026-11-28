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

export const parseMoney = (s: string): number | null => {
  const clean = s.replace(/[^\d.,]/g, '').replace(',', '.');
  if (!clean) return null;
  const n = Number(clean);
  return Number.isNaN(n) ? null : n;
};
