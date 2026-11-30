import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Pencil, Trash2 } from 'lucide-react';
import { addComment, editComment, removeComment, liveComments, useStore, type Comment } from '../store';
import { fmtDateTime } from '../dates';
import { ask } from './kit';

// Ненаписанный до конца текст хранится, пока открыта вкладка: уход на другой экран или перезагрузка его не стирают.
const drafts = new Map<string, string>();
const draftKey = (key: string) => `kontrol-postavok:draft:${key}`;
function readDraft(key: string) {
  if (drafts.has(key)) return drafts.get(key)!;
  try { return sessionStorage.getItem(draftKey(key)) ?? ''; } catch { return ''; }
}
function writeDraft(key: string, text: string) {
  if (text) drafts.set(key, text); else drafts.delete(key);
  try {
    if (text) sessionStorage.setItem(draftKey(key), text);
    else sessionStorage.removeItem(draftKey(key));
  } catch { /* хранилище недоступно — остаётся черновик в памяти */ }
}

export function Comments({ type, id, title, placeholder = 'Написать заметку…' }: { type: Comment['targetType']; id: string; title: string; placeholder?: string }) {
  const s = useStore();
  const list = liveComments(s, type, id);
  const key = `${type}:${id}`;
  const [text, setTextState] = useState(() => readDraft(key));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);

  const setText = (v: string) => { setTextState(v); writeDraft(key, v); };
  const grow = () => { const el = area.current; if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } };
  useEffect(grow, []);

  const send = () => { const t = text.trim(); if (!t) return; addComment(type, id, t); setText(''); requestAnimationFrame(grow); };

  return (
    <section className="section">
      <h2 className="section-title">{title}</h2>
      <div className="card comments">
        {list.map((c) => (
          <div key={c.id} className="comment">
            <div className="comment-meta">
              <span>{fmtDateTime(c.createdAt)}{c.editedAt ? ' · изменено' : ''}</span>
              {editing !== c.id && (
                <span className="comment-tools">
                  <button className="icon-btn sm" aria-label="Изменить" onClick={() => { setEditing(c.id); setDraft(c.text); }}><Pencil size={15} /></button>
                  <button className="icon-btn sm" aria-label="Удалить" onClick={async () => {
                    if (await ask({ title: 'Удалить комментарий?', text: 'Его можно будет вернуть из корзины.', ok: 'Удалить', danger: true })) removeComment(c.id);
                  }}><Trash2 size={15} /></button>
                </span>
              )}
            </div>
            {editing === c.id ? (
              <div className="comment-edit">
                <textarea value={draft} autoFocus rows={3} onChange={(e) => setDraft(e.target.value)} aria-label="Текст комментария" />
                <div className="row-end">
                  <button className="btn btn-quiet sm" onClick={() => setEditing(null)}>Отмена</button>
                  <button className="btn btn-primary sm" disabled={!draft.trim()} onClick={() => { editComment(c.id, draft.trim()); setEditing(null); }}>Сохранить</button>
                </div>
              </div>
            ) : <p className="comment-text">{c.text}</p>}
          </div>
        ))}
        <div className="composer">
          <textarea ref={area} rows={1} placeholder={placeholder} value={text} aria-label={placeholder.replace(/…$/, '')}
            onChange={(e) => { setText(e.target.value); grow(); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }} />
          <button className="send-btn" aria-label="Добавить" disabled={!text.trim()} onClick={send}><ArrowUp size={18} strokeWidth={2.5} /></button>
        </div>
      </div>
    </section>
  );
}
