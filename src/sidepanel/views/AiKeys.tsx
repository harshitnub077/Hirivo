import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Cpu } from 'lucide-react';
import type { UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { testGeminiConnection } from '../../llm/providers/gemini';
import { testGroqConnection } from '../../llm/providers/groq';
import { nanoAvailability, prepareNano } from '../../llm/providers/nano';
import { getUsageToday } from '../../llm/usage';
import { Callout, Field, Pill } from '../ui';

type Provider = 'groq' | 'gemini';

/** Free AI keys, kept in this browser. `short` shows only Groq, with the backups behind a link. */
export function AiKeys({ settings, short = false }: { settings: UserSettings; short?: boolean }) {
  const [keys, setKeys] = useState({ groq: settings.groqApiKey, gemini: settings.geminiApiKey, openrouter: settings.openrouterApiKey });
  const [test, setTest] = useState<Partial<Record<Provider, { success: boolean; message: string } | 'running'>>>({});
  const [nano, setNano] = useState<string>('checking');
  const usage = useLiveQuery(() => getUsageToday(), []);
  useEffect(() => void nanoAvailability().then(setNano), []);

  const save = () => patchSettings({ groqApiKey: keys.groq.trim(), geminiApiKey: keys.gemini.trim(), openrouterApiKey: keys.openrouter.trim() });
  const run = async (p: Provider) => {
    await save();
    setTest((t) => ({ ...t, [p]: 'running' }));
    const result = p === 'groq' ? await testGroqConnection(keys.groq) : await testGeminiConnection(keys.gemini);
    setTest((t) => ({ ...t, [p]: result }));
  };
  const line = (p: Provider) => {
    const t = test[p];
    return !t ? null : t === 'running' ? <span className="small muted">Testing…</span> : <Callout tone={t.success ? 'ok' : 'risk'}>{t.message}</Callout>;
  };

  const groq = (
    <>
      <ol className="setup-steps">
        <li>Open <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a> and sign in.</li>
        <li>Press <b>Create API Key</b> and copy it.</li>
        <li>Paste it here.</li>
      </ol>
      <Field label="Groq key">
        <div className="row">
          <input type="password" value={keys.groq} onChange={(e) => setKeys({ ...keys, groq: e.target.value })} placeholder="gsk_…" onBlur={save} />
          <button className="btn" onClick={() => run('groq')} disabled={!keys.groq}>Test</button>
        </div>
      </Field>
      {line('groq')}
    </>
  );
  const backups = (
    <div className="stack">
      <Field label="Gemini key" hint={<a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">Get a free Gemini key</a>}>
        <div className="row">
          <input type="password" value={keys.gemini} onChange={(e) => setKeys({ ...keys, gemini: e.target.value })} placeholder="AIza…" onBlur={save} />
          <button className="btn" onClick={() => run('gemini')} disabled={!keys.gemini}>Test</button>
        </div>
      </Field>
      {line('gemini')}
      <Field label="OpenRouter key"><input type="password" value={keys.openrouter} onChange={(e) => setKeys({ ...keys, openrouter: e.target.value })} placeholder="sk-or-…" onBlur={save} /></Field>
    </div>
  );

  if (short)
    return (
      <div className="stack">
        {groq}
        <details><summary className="small muted">I have a Gemini or OpenRouter key instead</summary><div style={{ marginTop: 10 }}>{backups}</div></details>
        <p className="small muted">Keys stay in this browser and go only to the provider they belong to.</p>
      </div>
    );
  return (
    <div className="stack">
      {groq}
      <div className="divider" />
      <p className="small muted">Backups. Hirivo switches to them when the free Groq limit runs out, which happens on busy days.</p>
      {backups}
      <Field label="Try first">
        <select value={settings.activeProvider} onChange={(e) => patchSettings({ activeProvider: e.target.value as UserSettings['activeProvider'] })}>
          <option value="groq">Groq</option><option value="gemini">Gemini</option><option value="openrouter">OpenRouter</option>
        </select>
      </Field>
      <div className="row between small">
        <span className="row muted"><Cpu /> On-device AI (Chrome)</span>
        {nano === 'available' ? <Pill tone="ok">Ready</Pill> : nano === 'downloadable' || nano === 'downloading' ? <button className="btn sm" onClick={async () => setNano(await prepareNano())}>{nano === 'downloading' ? 'Downloading…' : 'Enable'}</button> : <span className="muted">Not supported here</span>}
      </div>
      {usage && <p className="small muted num">Today: {usage.calls.groq ?? 0} Groq calls, {usage.calls.gemini ?? 0} Gemini, {usage.cacheHits} from cache.</p>}
    </div>
  );
}
