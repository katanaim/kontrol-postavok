import { useEffect, useState } from 'react';
import { CalendarDays, MessageSquare, Sparkles, ShieldCheck, ScanBarcode, Percent, Banknote } from 'lucide-react';
import { Sheet, Toggle, DateField, MoneyInput, ask } from '../ui/kit';
import { addContainer, updateContainer, addOrder, updateOrder, planFlags, addCustomTask, flagsOf, type Order, type OrderInput, type Container } from '../store';
import { STAGES, type StageId } from '../template';
import { parseMoney } from '../dates';
import { go } from '../router';
import { announceReopen } from './flows';

// Формы заполняются только в момент открытия (зависимость — open и id объекта, а не сам объект):
// синхронизация каждые 20 с заменяет объекты в хранилище, и введённое не должно пропадать.

// ---------- Контейнер ----------

export function ContainerSheet({ open, onClose, edit }: { open: boolean; onClose: () => void; edit?: Container }) {
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [init, setInit] = useState({ number: '', name: '' });
  useEffect(() => {
    if (!open) return;
    const start = { number: edit?.number ?? '', name: edit?.name ?? '' };
    setInit(start); setNumber(start.number); setName(start.name);
  }, [open, edit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = number !== init.number || name !== init.name;
  const ok = number.trim() && name.trim();
  const done = () => {
    if (!ok) return;
    if (edit) { updateContainer(edit.id, { number: number.trim(), name: name.trim() }); onClose(); }
    else { const id = addContainer(number.trim(), name.trim()); onClose(); go(`/c/${id}`); }
  };
  return (
    <Sheet open={open} title={edit ? 'Контейнер' : 'Новый контейнер'} onCancel={onClose} onDone={done} doneDisabled={!ok} doneLabel={edit ? 'Готово' : 'Создать'} dirty={dirty}>
      <label className="field">
        <span className="field-label">Номер контейнера</span>
        <input className="input" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Например, MSCU 123456-7" autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Название</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, 123 контейнер" onKeyDown={(e) => e.key === 'Enter' && done()} />
      </label>
    </Sheet>
  );
}

// ---------- Заказ ----------

const blankOrder = (): OrderInput => ({
  name: '', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: null, discount: false, advance: null, deposit: null,
});

const inputOf = (o: Order): OrderInput => {
  const { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit } = o;
  return { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit };
};
const INPUT_KEYS = Object.keys(blankOrder()) as (keyof OrderInput)[];
type MoneyKey = 'amount' | 'advance' | 'deposit';
const sameFlags = (a: OrderInput, b: OrderInput) => {
  const x = flagsOf(a), y = flagsOf(b);
  return x.novelties === y.novelties && x.chz === y.chz && x.atk === y.atk;
};

export function OrderSheet({ open, onClose, containerId, edit }: { open: boolean; onClose: () => void; containerId: string; edit?: Order }) {
  const [f, setF] = useState<OrderInput>(blankOrder);
  const [init, setInit] = useState<OrderInput>(blankOrder);
  const [comment, setComment] = useState('');
  // Сумма, набранная, но ещё не подтверждённая уходом из поля, — тоже несохранённый ввод.
  const [typed, setTyped] = useState<Partial<Record<MoneyKey, string>>>({});
  useEffect(() => {
    if (!open) return;
    const start = edit ? inputOf(edit) : blankOrder();
    setInit(start); setF(start); setComment(''); setTyped({});
  }, [open, edit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const up = <K extends keyof OrderInput>(k: K, v: OrderInput[K]) => setF((p) => ({ ...p, [k]: v }));
  const ok = f.name.trim().length > 0;
  const dirty = INPUT_KEYS.some((k) => f[k] !== init[k]) || comment !== ''
    || (Object.keys(typed) as MoneyKey[]).some((k) => parseMoney(typed[k]!) !== init[k]);

  const done = async () => {
    if (!ok) return;
    if (!edit) {
      const id = addOrder(containerId, { ...f, name: f.name.trim() }, comment);
      onClose(); go(`/o/${id}`); return;
    }
    // Сохраняем только то, что поменяли в этой форме: правки с другого устройства, пришедшие
    // пока форма открыта, не затираются.
    const input = inputOf(edit);
    for (const k of INPUT_KEYS) if (f[k] !== init[k]) (input as Record<string, unknown>)[k] = f[k];
    input.name = input.name.trim();
    // Спрашиваем про лишние задачи, только если в этот раз поменяли «Новинки», «Честный знак» или АТК.
    const plan = sameFlags(input, inputOf(edit)) ? { remove: [] } : planFlags(edit.id, flagsOf(input));
    let remove = false;
    if (plan.remove.length) {
      const doneCount = plan.remove.filter((t) => t.done).length;
      const answer = await ask({
        title: 'Убрать задачи из чек-листа?',
        text: `Больше не нужны: ${plan.remove.map((t) => `«${t.title}»`).join(', ')}` +
          (doneCount ? ` (выполнено: ${doneCount})` : '') + '. Их можно будет вернуть из корзины.',
        ok: 'Убрать', cancel: 'Оставить',
      });
      if (answer === null) return; // окно закрыли — остаёмся в форме, ничего не сохраняем
      remove = answer;
    }
    updateOrder(edit.id, input, remove);
    onClose();
    announceReopen(); // в завершённый заказ добавились задачи — он снова в работе
  };

  const moneyRow = (k: MoneyKey, label: string) => (
    <label className="group-row" onChange={(e) => { const v = (e.target as HTMLInputElement).value; setTyped((p) => ({ ...p, [k]: v })); }}>
      <Banknote size={20} className="row-icon" /><span className="row-label">{label}</span>
      <MoneyInput value={f[k]} onChange={(v) => up(k, v)} />
    </label>
  );

  return (
    <Sheet open={open} title={edit ? 'Заказ' : 'Добавить заказ'} onCancel={onClose} onDone={done} doneDisabled={!ok} dirty={dirty}>
      <label className="field">
        <span className="field-label">Название заказа</span>
        <input className="input" value={f.name} onChange={(e) => up('name', e.target.value)} placeholder="Например, Игрушки" autoFocus={!edit} />
      </label>

      <div className="group">
        <div className="group-row">
          <Sparkles size={20} className="row-icon" /><span className="row-label">Есть новинки</span>
          <Toggle label="Есть новинки" checked={f.novelties} onChange={(v) => up('novelties', v)} />
        </div>
        <div className="group-row">
          <ShieldCheck size={20} className="row-icon" /><span className="row-label">Есть «Честный знак»</span>
          <Toggle label="Есть Честный знак" checked={f.chz} onChange={(v) => up('chz', v)} />
        </div>
        {f.chz && (
          <div className="group-row">
            <ScanBarcode size={20} className="row-icon" /><span className="row-label">Будем делать АТК</span>
            <Toggle label="Будем делать АТК" checked={f.atk} onChange={(v) => up('atk', v)} />
          </div>
        )}
      </div>

      <div className="group">
        <label className="group-row">
          <CalendarDays size={20} className="row-icon" /><span className="row-label">Дата размещения</span>
          <DateField value={f.placedAt} onChange={(v) => up('placedAt', v)} />
        </label>
        <label className="group-row">
          <CalendarDays size={20} className="row-icon" /><span className="row-label">Дата готовности</span>
          <DateField value={f.readyAt} onChange={(v) => up('readyAt', v)} />
        </label>
      </div>

      <div className="group">
        {moneyRow('amount', 'Сумма заказа')}
        <div className="group-row">
          <Percent size={20} className="row-icon" /><span className="row-label">Были скидки</span>
          <Toggle label="Были скидки" checked={f.discount} onChange={(v) => up('discount', v)} />
        </div>
        {moneyRow('advance', 'Сумма аванса')}
        {moneyRow('deposit', 'Сумма депозита')}
      </div>

      {!edit && (
        <div className="group">
          <div className="group-row group-row-top">
            <MessageSquare size={20} className="row-icon" />
            <textarea className="inline-textarea" rows={2} placeholder="Комментарий к заказу" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
        </div>
      )}
    </Sheet>
  );
}

// ---------- Своя задача ----------

export function TaskSheet({ open, onClose, orderId }: { open: boolean; onClose: () => void; orderId: string }) {
  const [title, setTitle] = useState('');
  const [stage, setStage] = useState<StageId>('extra');
  const [due, setDue] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  useEffect(() => { if (open) { setTitle(''); setStage('extra'); setDue(null); setComment(''); } }, [open]);
  const dirty = title !== '' || stage !== 'extra' || due !== null || comment !== '';
  const done = () => {
    if (!title.trim()) return;
    addCustomTask(orderId, title.trim(), stage, due, comment);
    onClose();
  };
  return (
    <Sheet open={open} title="Новая задача" onCancel={onClose} onDone={done} doneDisabled={!title.trim()} doneLabel="Добавить" dirty={dirty}>
      <label className="field">
        <span className="field-label">Название</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Что нужно сделать" autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Этап</span>
        <select className="input" value={stage} onChange={(e) => setStage(e.target.value as StageId)}>
          {STAGES.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </label>
      <div className="group">
        <label className="group-row">
          <CalendarDays size={20} className="row-icon" /><span className="row-label">Срок</span>
          <DateField value={due} onChange={setDue} placeholder="Без срока" />
        </label>
        <div className="group-row group-row-top">
          <MessageSquare size={20} className="row-icon" />
          <textarea className="inline-textarea" rows={2} placeholder="Комментарий" value={comment} onChange={(e) => setComment(e.target.value)} />
        </div>
      </div>
    </Sheet>
  );
}
