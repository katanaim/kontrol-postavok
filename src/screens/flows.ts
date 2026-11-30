import { getState, toggleTask, setOrderStatus, setArchived, liveOrders, takeReopenNotice } from '../store';
import { ask, showToast } from '../ui/kit';

/** Если последнее действие вернуло завершённый заказ в работу — коротко сообщить об этом. */
export function announceReopen() {
  const r = takeReopenNotice();
  if (!r) return;
  showToast(r.containerUnarchived ? 'Контейнер возвращён из архива' : 'Заказ возвращён в работу');
}

/** Отметка задачи + предложения завершить заказ и архивировать контейнер (только с подтверждением). */
export async function toggleWithFlow(taskId: string) {
  const allDone = toggleTask(taskId);
  announceReopen();
  if (!allDone) return;
  const s = getState();
  const order = s.orders.find((o) => o.id === s.tasks.find((t) => t.id === taskId)!.orderId)!;
  if (order.status === 'done') return;
  await offerFinish(order.id);
}

export async function offerFinish(orderId: string) {
  const ok = await ask({ title: 'Все задачи выполнены. Завершить заказ?', ok: 'Завершить заказ', cancel: 'Оставить в работе' });
  if (!ok) return;
  setOrderStatus(orderId, 'done');
  const s = getState();
  const containerId = s.orders.find((o) => o.id === orderId)!.containerId;
  const c = s.containers.find((x) => x.id === containerId)!;
  const all = liveOrders(s, containerId);
  // Контейнер уже в архиве — второй раз не спрашиваем.
  if (!c.archived && all.every((o) => o.status === 'done')) {
    const arch = await ask({ title: `Все заказы в «${c.name}» завершены`, text: 'Переместить контейнер в архив? Вернуть его можно в любой момент.', ok: 'В архив', cancel: 'Пока нет' });
    if (arch) setArchived(containerId, true);
  }
}
