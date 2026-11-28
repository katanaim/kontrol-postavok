import { useState } from 'react';
import { CalendarDays, Ship, Anchor, TrainFront, History, ChevronDown } from 'lucide-react';
import { useStore, setTransport, type Currency, type Money, type TransportField } from '../store';
import { TopBar, Empty, DateField, MoneyInput } from '../ui/kit';
import { fmtDateTime } from '../dates';

const LABEL: Record<TransportField, string> = { etd: 'ETD', eta: 'ETA', loadDate: 'Дата загрузки', freight: 'Фрахт', rail: 'ЖД-доставка' };
const CURS: Currency[] = ['USD', 'RUB', 'CNY', 'EUR'];

function MoneyRow({ icon, label, value, onChange }: { icon: React.ReactNode; label: string; value: Money; onChange: (m: Money) => void }) {
  return (
    <label className="group-row">
      {icon}<span className="row-label">{label}</span>
      <MoneyInput value={value.amount} onChange={(amount) => onChange({ ...value, amount })} placeholder="—" />
      <select className="cur-select" aria-label={`Валюта: ${label}`} value={value.cur} onChange={(e) => onChange({ ...value, cur: e.target.value as Currency })}>
        {CURS.map((c) => <option key={c}>{c}</option>)}
      </select>
    </label>
  );
}

export function TransportScreen({ id }: { id: string }) {
  const s = useStore();
  const c = s.containers.find((x) => x.id === id);
  const [showHistory, setShowHistory] = useState(false);
  if (!c) return <div className="screen"><TopBar backTo="/" /><Empty title="Контейнер не найден" /></div>;
  const t = c.transport;
  const hist = s.transportHistory.filter((h) => h.containerId === id).sort((a, b) => b.at - a.at);
  const fmtVal = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('.') : v);

  return (
    <div className="screen">
      <TopBar backTo={`/c/${id}`} title="Транспортные данные" />
      <div className="content">
        <p className="subtitle">{c.name}</p>
        <div className="group">
          <label className="group-row">
            <Ship size={20} className="row-icon" /><span className="row-label">ETD</span>
            <DateField value={t.etd} onChange={(v) => setTransport(id, 'etd', v)} placeholder="—" />
          </label>
          <label className="group-row">
            <Anchor size={20} className="row-icon" /><span className="row-label">ETA</span>
            <DateField value={t.eta} onChange={(v) => setTransport(id, 'eta', v)} placeholder="—" />
          </label>
          <label className="group-row">
            <CalendarDays size={20} className="row-icon" /><span className="row-label">Дата загрузки</span>
            <DateField value={t.loadDate} onChange={(v) => setTransport(id, 'loadDate', v)} placeholder="—" />
          </label>
        </div>
        <div className="group">
          <MoneyRow icon={<Ship size={20} className="row-icon" />} label="Фрахт" value={t.freight} onChange={(m) => setTransport(id, 'freight', m)} />
          <MoneyRow icon={<TrainFront size={20} className="row-icon" />} label="ЖД-доставка" value={t.rail} onChange={(m) => setTransport(id, 'rail', m)} />
        </div>
        <p className="hint">От ETA автоматически считаются сроки задач «Получить расчёт ТП» (−3 дня) и «Китаец прислал телекс?» (−2 дня).</p>

        <button className="card nav-card mt" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
          <History size={22} strokeWidth={1.75} className="nav-card-icon" />
          <span className="nav-card-text"><b>История изменений</b><span>{hist.length ? `Записей: ${hist.length}` : 'Изменений пока не было'}</span></span>
          <ChevronDown size={20} className={'chev' + (showHistory ? ' is-up' : '')} />
        </button>
        {showHistory && hist.length > 0 && (
          <ul className="card history mt-sm">
            {hist.map((h) => (
              <li key={h.id}>
                <span className="muted">{fmtDateTime(h.at)}</span>
                <span><b>{LABEL[h.field]}</b>: {fmtVal(h.from)} → {fmtVal(h.to)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
