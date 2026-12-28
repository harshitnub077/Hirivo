import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2 } from 'lucide-react';
import { db, type AnswerMemory } from '../../db';

/** What the user typed on forms, kept for the next one: correct it, or have it forgotten. */
export function SavedAnswersList() {
  const rows = useLiveQuery(() => db.answers.orderBy('savedAt').reverse().toArray(), []) ?? [];
  const change = (row: AnswerMemory, text: string) => {
    const value = Array.isArray(row.value) ? text.split(/\s*,\s*/).filter(Boolean) : text.trim();
    if (value.length && String(value) !== String(row.value)) db.answers.update(row.id, { value, savedAt: Date.now() });
  };
  return (
    <div className="stack">
      <div className="h1">Remembered from forms</div>
      <p className="small muted">When you answer a question Hirivo left for you, it is kept here, on this computer, and used the next time a form asks the same. Personal questions, ID numbers and anything about one job are never kept.</p>
      {rows.length === 0 && <p className="small muted">Nothing yet.</p>}
      {rows.length > 0 && (
        <div className="list">
          {rows.map((r) => (
            <div key={r.id} className="list-item ask-once">
              <label htmlFor={`saved-${r.id}`}>{r.label}</label>
              <div className="row">
                <input id={`saved-${r.id}`} key={String(r.value)} defaultValue={[r.value].flat().join(', ')} onBlur={(e) => change(r, e.target.value)} />
                <button type="button" className="btn icon ghost" aria-label={`Forget the answer to ${r.label}`} title="Forget this answer" onClick={() => db.answers.delete(r.id)}><Trash2 /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
