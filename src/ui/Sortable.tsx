import { createContext, useContext, useState, type ReactNode } from 'react';
import {
  DndContext, closestCenter, pointerWithin, PointerSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, useDroppable,
  type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from './restrict';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';

// Перетаскивание только за ручку: мышь — после сдвига на 4 px, палец — после короткого удержания, клавиатура — Enter/пробел.
function useDragSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

// Под пальцем/курсором — точная цель; с клавиатуры — ближайшая.
const collision: CollisionDetection = (args) => {
  const hit = pointerWithin(args);
  return hit.length ? hit : closestCenter(args);
};

/** Один список (контейнеры на главной). */
export function SortableList<T extends { id: string }>({ items, onReorder, render, className }: {
  items: T[]; onReorder: (ids: string[]) => void; render: (item: T, handle: ReactNode) => ReactNode; className?: string;
}) {
  const sensors = useDragSensors();
  const onEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = items.map((i) => i.id);
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(ids, from, to));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onEnd} modifiers={[restrictToVerticalAxis]}>
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <div className={className}>
          {items.map((item) => <Row key={item.id} id={item.id}>{(h) => render(item, h)}</Row>)}
        </div>
      </SortableContext>
    </DndContext>
  );
}

// ---------- Несколько списков в одной области (этапы чек-листа) ----------

export type BoardGroupInfo = { id: string; ids: string[]; open: boolean };
export type BoardMove = { id: string; from: string; to: string; ids: string[] };

type Drag = { active: string; from: string; over: string | null } | null;
const BoardCtx = createContext<Drag>(null);

/** Группа, над которой сейчас перетаскивают задачу из другой группы (для подсветки). */
export function useDropTarget(groupId: string) {
  const d = useContext(BoardCtx);
  return !!d && d.over === groupId && d.from !== groupId;
}

type Data = { group?: string; header?: boolean } | undefined;

/** Куда встанет задача: группа и новый порядок в ней. null — ничего не меняется. */
export function planDrop(groups: BoardGroupInfo[], activeId: string, over: { id: string; group: string; header: boolean; below: boolean }): BoardMove | null {
  const from = groups.find((g) => g.ids.includes(activeId));
  const to = groups.find((g) => g.id === over.group);
  if (!from || !to) return null;
  const rest = to.ids.filter((x) => x !== activeId);
  let index: number;
  if (over.header) index = to.open ? 0 : rest.length;
  else if (from.id === to.id) {
    const oldI = to.ids.indexOf(activeId);
    const newI = to.ids.indexOf(over.id);
    if (newI < 0) return null;
    const ids = arrayMove(to.ids, oldI, newI);
    return ids.join() === to.ids.join() ? null : { id: activeId, from: from.id, to: to.id, ids };
  } else {
    const i = rest.indexOf(over.id);
    index = i < 0 ? rest.length : i + (over.below ? 1 : 0);
  }
  const ids = [...rest.slice(0, index), activeId, ...rest.slice(index)];
  if (from.id === to.id && ids.join() === to.ids.join()) return null;
  return { id: activeId, from: from.id, to: to.id, ids };
}

/**
 * Одна область перетаскивания на все группы: задачу можно перенести внутри этапа,
 * в другой открытый этап или на заголовок свёрнутого этапа.
 */
export function SortableBoard({ groups, onMove, children }: { groups: BoardGroupInfo[]; onMove: (m: BoardMove) => void; children: ReactNode }) {
  const sensors = useDragSensors();
  const [drag, setDrag] = useState<Drag>(null);
  const groupOf = (data: Data, id: string) => data?.group ?? groups.find((g) => g.ids.includes(id))?.id ?? null;

  const onStart = (e: DragStartEvent) => {
    const id = String(e.active.id);
    const from = groupOf(e.active.data.current as Data, id);
    if (from) setDrag({ active: id, from, over: from });
  };
  const onOver = (e: DragOverEvent) => {
    setDrag((d) => (d ? { ...d, over: e.over ? groupOf(e.over.data.current as Data, String(e.over.id)) : null } : d));
  };
  const onEnd = (e: DragEndEvent) => {
    setDrag(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const data = over.data.current as Data;
    const group = groupOf(data, String(over.id));
    if (!group) return;
    const r = active.rect.current.translated;
    const below = !!r && r.top + r.height / 2 > over.rect.top + over.rect.height / 2;
    const m = planDrop(groups, String(active.id), { id: String(over.id), group, header: !!data?.header, below });
    if (m) onMove(m);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={collision} modifiers={[restrictToVerticalAxis]}
      onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => setDrag(null)}>
      <BoardCtx.Provider value={drag}>{children}</BoardCtx.Provider>
    </DndContext>
  );
}

/** Строки одной группы (только для раскрытого этапа). */
export function BoardList<T extends { id: string }>({ group, items, render, className }: {
  group: string; items: T[]; render: (item: T, handle: ReactNode) => ReactNode; className?: string;
}) {
  return (
    <SortableContext id={group} items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
      <div className={className}>
        {items.map((item) => <Row key={item.id} id={item.id} group={group}>{(h) => render(item, h)}</Row>)}
      </div>
    </SortableContext>
  );
}

/** Заголовок группы, на который можно бросить задачу (в т.ч. когда этап свёрнут). */
export function DropHeader({ group, children }: { group: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id: `group:${group}`, data: { group, header: true } });
  return <div ref={setNodeRef} className="drop-head">{children}</div>;
}

function Row({ id, group, children }: { id: string; group?: string; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, data: group ? { group } : undefined });
  const handle = (
    <button type="button" className="grip" aria-label="Перетащить" {...attributes} {...listeners} onClick={(e) => e.stopPropagation()}>
      <GripVertical size={18} />
    </button>
  );
  return (
    <div ref={setNodeRef} className={'sortable-row' + (isDragging ? ' is-dragging' : '')}
      style={{ transform: CSS.Translate.toString(transform), transition }}>
      {children(handle)}
    </div>
  );
}
