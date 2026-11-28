import { useState } from 'react';
import { ArrowUp, Pencil, Trash2 } from 'lucide-react';
import { addComment, editComment, removeComment, useStore, type Comment } from '../store';
import { fmtDateTime } from '../dates';
import { ask } from './kit';

export function Comments({ type, id, title, placeholder = 'Написать заметку…' }: { type: Comment['targetType']; id: string; title: string; placeholder?: string }) {
  const s = useStore();
  const list = s.comments.filter((c) => c.targetType === type && c.targetId === id).sort((a, b) => a.createdAt - b.createdAt);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const send = () => { const t = text.trim(); if (!t) return; addComment(type, id, t); setText(''); };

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
                    if (await ask({ title: 'Удалить запись?', ok: 'Удалить', danger: true })) removeComment(c.id);
                  }}><Trash2 size={15} /></button>
                </span>
              )}
            </div>
            {editing === c.id ? (
              <div className="comment-edit">
                <textarea value={draft} autoFocus rows={3} onChange={(e) => setDraft(e.target.value)} />
                <div className="row-end">
                  <button className="btn btn-quiet sm" onClick={() => setEditing(null)}>Отмена</button>
                  <button className="btn btn-primary sm" disabled={!draft.trim()} onClick={() => { editComment(c.id, draft.trim()); setEditing(null); }}>Сохранить</button>
                </div>
              </div>
            ) : <p className="comment-text">{c.text}</p>}
          </div>
        ))}
        <div className="composer">
          <textarea rows={1} placeholder={placeholder} value={text}
            onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px'; }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }} />
          <button className="send-btn" aria-label="Добавить" disabled={!text.trim()} onClick={send}><ArrowUp size={18} strokeWidth={2.5} /></button>
        </div>
      </div>
    </section>
  );
}
