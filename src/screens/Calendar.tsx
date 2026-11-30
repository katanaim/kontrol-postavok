import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { State } from '../store';
import { colorHex } from '../colors';
import { agendaByDay, dayTitle, weekdayOf, DayCard, MONTHS, WEEKDAYS } from './agenda';

const pad = (n: number) => String(n).padStart(2, '0');
const monthOf = (iso: string) => iso.slice(0, 7); // 'YYYY-MM'
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

// Какой месяц и день открыты — помним, пока приложение открыто (вернулись из заказа — календарь там же).
// day: null — сегодня (в текущем месяце) или 1-е число (в другом).
let memory: { month: string | null; day: string | null } = { month: null, day: null };
export function resetCalendar() { memory = { month: null, day: null }; }

/** Сетка месяца с понедельника: null — пустые клетки до 1-го числа и после последнего. */
export function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number);
  const count = new Date(y, m, 0).getDate();
  const cells: (string | null)[] = Array(weekdayOf(`${month}-01`)).fill(null);
  for (let d = 1; d <= count; d++) cells.push(`${month}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

const MAX_DOTS = 3;

export function CalendarView({ s, now }: { s: State; now: string }) {
  const [month, setMonth] = useState(() => memory.month ?? monthOf(now));
  const [day, setDay] = useState<string | null>(() => memory.day);
  useEffect(() => { memory = { month, day }; }, [month, day]);

  const selected = day && monthOf(day) === month ? day : month === monthOf(now) ? now : `${month}-01`;
  const agenda = agendaByDay(s);
  const items = agenda.get(selected) ?? [];
  const [y, m] = month.split('-').map(Number);
  const shift = (by: number) => { setMonth((p) => shiftMonth(p, by)); setDay(null); };
  const toToday = () => { setMonth(monthOf(now)); setDay(null); };

  return (
    <>
      <div className="card cal">
        <div className="cal-head">
          <h2 className="cal-title">{MONTHS[m - 1]} {y}</h2>
          {selected !== now && <button type="button" className="text-btn cal-today" onClick={toToday}>Сегодня</button>}
          <button type="button" className="icon-btn" aria-label="Предыдущий месяц" onClick={() => shift(-1)}><ChevronLeft size={22} /></button>
          <button type="button" className="icon-btn" aria-label="Следующий месяц" onClick={() => shift(1)}><ChevronRight size={22} /></button>
        </div>
        <div className="cal-week" aria-hidden="true">{WEEKDAYS.map((w) => <span key={w}>{w}</span>)}</div>
        <div className="cal-grid">
          {monthCells(month).map((iso, i) => {
            if (!iso) return <span key={'x' + i} className="cal-blank" />;
            const list = agenda.get(iso) ?? [];
            const over = iso < now && list.some((it) => it.kind === 'task');
            const cls = 'cal-day' + (iso === now ? ' is-today' : '') + (iso === selected ? ' is-selected' : '') + (over ? ' is-over' : '');
            return (
              <button key={iso} type="button" className={cls} data-date={iso} aria-pressed={iso === selected}
                aria-label={dayTitle(iso, now) + (list.length ? `, задач: ${list.length}` : '')} onClick={() => setDay(iso)}>
                <span className="cal-num">{Number(iso.slice(8))}</span>
                <span className="cal-dots" aria-hidden="true">
                  {list.slice(0, MAX_DOTS).map((it, k) => <i key={k} style={{ background: colorHex(it.color) }} />)}
                  {list.length > MAX_DOTS && <b>+{list.length - MAX_DOTS}</b>}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <section className="section cal-list">
        <h2 className="section-title">{dayTitle(selected, now)}</h2>
        {items.length ? <DayCard s={s} date={selected} items={items} now={now} /> : <p className="muted pad">Нет задач</p>}
      </section>
    </>
  );
}
