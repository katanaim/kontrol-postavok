import { useEffect, useState } from 'react';
import { CalendarDays, MessageSquare, Sparkles, ShieldCheck, ScanBarcode, Percent, Banknote } from 'lucide-react';
import { Sheet, Toggle, DateField, MoneyInput, ask } from '../ui/kit';
import { addContainer, updateContainer, addOrder, updateOrder, planFlags, addCustomTask, flagsOf, type Order, type OrderInput, type Container } from '../store';
import { STAGES, type StageId } from '../template';
import { go } from '../router';

// ---------- Контейнер ----------

export function ContainerSheet({ open, onClose, edit }: { open: boolean; onClose: () => void; edit?: Container }) {
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  useEffect(() => { if (open) { setNumber(edit?.number ?? ''); setName(edit?.name ?? ''); } }, [open, edit]);
  const ok = number.trim() && name.trim();
  const done = () => {
    if (!ok) return;
    if (edit) { updateContainer(edit.id, { number: number.trim(), name: name.trim() }); onClose(); }
    else { const id = addContainer(number.trim(), name.trim()); onClose(); go(`/c/${id}`); }
  };
  return (
    <Sheet open={open} title={edit ? 'Контейнер' : 'Новый контейнер'} onCancel={onClose} onDone={done} doneDisabled={!ok} doneLabel={edit ? 'Готово' : 'Создать'}>
      <label className="field">
        <span className="field-label">Номер контейнера</span>
        <input className="input" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Например, MSCU 123456-7" autoFocus />
      </label>
      <label className="field">
        <span className="field-label">Название</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, 123 контейнер" onKeyDown={(e) => e.key === 'Enter' && done()} />
      </label>
      {!edit && <p className="hint">Транспортные данные можно заполнить позже, когда будет букинг.</p>}
    </Sheet>
  );
}

// ---------- Заказ ----------

const blankOrder = (): OrderInput => ({
  name: '', novelties: false, chz: false, atk: false, placedAt: null, readyAt: null,
  amount: null, discount: false, advance: null, deposit: null,
});

export function OrderSheet({ open, onClose, containerId, edit }: { open: boolean; onClose: () => void; containerId: string; edit?: Order }) {
  const [f, setF] = useState<OrderInput>(blankOrder);
  const [comment, setComment] = useState('');
  useEffect(() => {
    if (!open) return;
    setComment('');
    if (edit) {
      const { name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit } = edit;
      setF({ name, novelties, chz, atk, placedAt, readyAt, amount, discount, advance, deposit });
    } else setF(blankOrder());
  }, [open, edit]);
  const up = <K extends keyof OrderInput>(k: K, v: OrderInput[K]) => setF((p) => ({ ...p, [k]: v }));
  const ok = f.name.trim().length > 0;

  const done = async () => {
    if (!ok) return;
    const input = { ...f, name: f.name.trim() };
    if (!edit) {
      const id = addOrder(containerId, input, comment);
      onClose(); go(`/o/${id}`); return;
    }
    const plan = planFlags(edit.id, flagsOf(input));
    let remove = false;
    if (plan.remove.length) {
      const doneCount = plan.remove.filter((t) => t.done).length;
      remove = await ask({
        title: 'Убрать задачи из чек-листа?',
        text: `После изменения параметров больше не нужны: ${plan.remove.map((t) => `«${t.title}»`).join(', ')}.` +
          (doneCount ? ` Из них выполнено: ${doneCount}.` : '') + ' Они попадут в корзину вместе с историей — их можно будет вернуть.',
        ok: 'Убрать', cancel: 'Оставить',
      });
    }
    updateOrder(edit.id, input, remove);
    onClose();
  };

  return (
    <Sheet open={open} title={edit ? 'Заказ' : 'Добавить заказ'} onCancel={onClose} onDone={done} doneDisabled={!ok}>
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
        <label className="group-row">
          <Banknote size={20} className="row-icon" /><span className="row-label">Сумма заказа</span>
          <MoneyInput value={f.amount} onChange={(v) => up('amount', v)} />
        </label>
        <div className="group-row">
          <Percent size={20} className="row-icon" /><span className="row-label">Были скидки</span>
          <Toggle label="Были скидки" checked={f.discount} onChange={(v) => up('discount', v)} />
        </div>
        <label className="group-row">
          <Banknote size={20} className="row-icon" /><span className="row-label">Сумма аванса</span>
          <MoneyInput value={f.advance} onChange={(v) => up('advance', v)} />
        </label>
        <label className="group-row">
          <Banknote size={20} className="row-icon" /><span className="row-label">Сумма депозита</span>
          <MoneyInput value={f.deposit} onChange={(v) => up('deposit', v)} />
        </label>
      </div>

      {!edit && (
        <div className="group">
          <div className="group-row group-row-top">
            <MessageSquare size={20} className="row-icon" />
            <textarea className="inline-textarea" rows={2} placeholder="Комментарий к заказу" value={comment} onChange={(e) => setComment(e.target.value)} />
          </div>
        </div>
      )}
      {!edit && <p className="hint">Чек-лист соберётся автоматически по этим ответам. Параметры можно поменять позже.</p>}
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
  const done = () => {
    if (!title.trim()) return;
    addCustomTask(orderId, title.trim(), stage, due, comment);
    onClose();
  };
  return (
    <Sheet open={open} title="Новая задача" onCancel={onClose} onDone={done} doneDisabled={!title.trim()} doneLabel="Добавить">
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
