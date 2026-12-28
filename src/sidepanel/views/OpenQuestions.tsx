import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings } from '../../db/settings';
import { answerId, openQuestions, rememberAnswers, resumeAnswered, type HeldUp } from '../../services/answerMemory';
import { startAutopilot } from '../../services/autopilot/client';
import { toast } from '../toast';

/** Questions company forms asked that only the user can answer: once here, and Hirivo uses it everywhere. */
export function OpenQuestions({ max = 3 }: { max?: number }) {
  const all = useLiveQuery(openQuestions, []) ?? [];
  if (!all.length) return null;
  return (
    <section className="part">
      <div className="part-head">
        <h2 className="h1">Answer once <span className="n">{all.length}</span></h2>
      </div>
      <p className="small muted">Company forms asked these. Hirivo finishes the waiting applications with your answer and reuses it on other forms.</p>
      <div className="list">
        {all.slice(0, max).map((q) => <Ask key={q.id} q={q} />)}
      </div>
    </section>
  );
}

function Ask({ q }: { q: HeldUp }) {
  const [value, setValue] = useState('');
  const many = q.kind === 'checkboxes';
  const save = async (answer: string | string[]) => {
    if (!answer.length) return;
    await rememberAnswers([{ label: q.label, value: answer, field: q.field }]);
    const resumed = await resumeAnswered();
    const on = Boolean((await getSettings()).autopilot?.enabled);
    if (resumed && on) await startAutopilot();
    const these = `${resumed} ${resumed === 1 ? 'application' : 'applications'}`;
    toast(!resumed ? 'Saved for every form.' : on ? `Saved. Finishing ${these}.` : `Saved. Press Start and Hirivo finishes ${these}.`);
  };
  const id = `ask-${answerId(q.label).replace(/ /g, '-').slice(0, 60)}`;
  return (
    <form
      className="list-item ask-once"
      onSubmit={(e) => {
        e.preventDefault();
        save(many ? [value] : value.trim());
      }}
    >
      <label htmlFor={id} className="grow">{q.label}</label>
      <span className="small muted">{q.companies.slice(0, 3).join(', ')}{q.companies.length > 3 ? ` and ${q.companies.length - 3} more` : ''}</span>
      <div className="row">
        {q.options.length > 1 ? (
          <select id={id} value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose…</option>
            {q.options.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        ) : (
          <input id={id} value={value} onChange={(e) => setValue(e.target.value)} />
        )}
        <button className="btn strong" disabled={!value.trim()}>Save</button>
      </div>
    </form>
  );
}
