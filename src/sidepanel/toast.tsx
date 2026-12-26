import { useEffect, useState } from 'react';

type Note = { id: number; text: string; undo?: () => unknown };
let show: ((n: Note) => void) | null = null;
let count = 0;

/** Says what just happened at the bottom of the panel, with a way to take it back. */
export const toast = (text: string, undo?: Note['undo']) => show?.({ id: ++count, text, undo });

export function Toaster() {
  const [note, setNote] = useState<Note | null>(null);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    show = (n) => (setHeld(false), setNote(n));
    return () => void (show = null);
  }, []);
  useEffect(() => {
    if (!note || held) return;
    const t = setTimeout(() => setNote(null), note.undo ? 6000 : 2500);
    return () => clearTimeout(t);
  }, [note, held]);
  return (
    <div className="toasts" role="status">
      {note && (
        <div key={note.id} className="toast" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
          <span className="truncate">{note.text}</span>
          {note.undo && <button type="button" onClick={async () => (setNote(null), await note.undo?.())}>Undo</button>}
        </div>
      )}
    </div>
  );
}
