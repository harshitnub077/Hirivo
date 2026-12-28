import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, Download, FileText, KeyRound, Mail, Palette, Plus, Trash2, Upload, UserRound, Zap } from 'lucide-react';
import { db, ResumeFact, ResumeRecord, UserSettings, VoiceProfile } from '../../db';
import { patchSettings } from '../../db/settings';
import { buildProfile, saveProfile as saveResumeProfile } from '../../services/resumeImport';
import { calibrateVoiceProfile } from '../../services/voiceFingerprint';
import { OpenQuestions } from './OpenQuestions';
import { SavedAnswersList } from './SavedAnswers';
import type { GoTo } from '../App';
import { Callout, Field, Segmented } from '../ui';
import { AiKeys } from './AiKeys';
import { AutomationSettings } from './AutopilotViews';
import { GmailSection } from './GmailSection';
import { ResumeImport } from './ResumeImport';

export type SettingsPage = 'resume' | 'profile' | 'answers' | 'automation' | 'ai' | 'gmail' | 'app';

// Messages elsewhere say "Settings → Gmail": these titles are the names they use.
const TITLE: Record<SettingsPage, string> = {
  resume: 'Resume',
  profile: 'Profile',
  answers: 'Answers',
  automation: 'Automation',
  ai: 'AI keys',
  gmail: 'Gmail',
  app: 'App and privacy',
};

interface Props {
  page: SettingsPage | null;
  onPage: (p: SettingsPage | null) => void;
  settings: UserSettings;
  resume: ResumeRecord | null;
  facts: ResumeFact[];
  voiceProfile?: VoiceProfile;
  goTo: GoTo;
}

export function SettingsView({ page, onPage, settings, resume, facts, voiceProfile, goTo }: Props) {
  const [profile, setProfile] = useState(settings);
  const [resumeText, setResumeText] = useState(resume?.rawText || '');
  const [newFact, setNewFact] = useState('');
  const [samples, setSamples] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const resumeFile = useLiveQuery(() => db.resumeFiles.get('primary'), []);

  const flash = (msg: string) => {
    setNote(msg);
    setTimeout(() => setNote((n) => (n === msg ? null : n)), 2500);
  };

  const saveResume = async () => {
    if (!resumeText.trim()) return;
    const profile = await buildProfile(resumeText);
    await saveResumeProfile(null, resumeText, profile);
    flash(`Saved. ${profile.facts.length} facts found. Delete any that aren't true or useful.`);
  };

  const saveAnswers = async () => {
    const t = (k: keyof UserSettings) => String(profile[k] ?? '').trim() || undefined;
    await patchSettings({
      currentCompany: t('currentCompany'),
      currentTitle: t('currentTitle'),
      degree: t('degree'),
      graduationYear: t('graduationYear'),
      country: t('country'),
      authorizedCountries: t('authorizedCountries'),
      noticePeriod: t('noticePeriod'),
      earliestStart: t('earliestStart'),
      currentCtc: t('currentCtc'),
      expectedCtc: t('expectedCtc'),
      languages: t('languages'),
      howDidYouHear: t('howDidYouHear'),
      major: t('major'),
      cgpa: t('cgpa'),
      tenthPercent: t('tenthPercent'),
      twelfthPercent: t('twelfthPercent'),
      state: t('state'),
      postalCode: t('postalCode'),
      address: t('address'),
      expectedStipend: t('expectedStipend'),
      availableMonths: Number(profile.availableMonths) || undefined,
      willingToRelocate: profile.willingToRelocate || undefined,
      eeoDecline: Boolean(profile.eeoDecline),
    });
    flash('Answers saved. Fill uses them on every application.');
  };

  const addFact = async () => {
    if (!newFact.trim()) return;
    const next = Math.max(0, ...facts.map((f) => Number(f.id.replace(/\D/g, '')) || 0)) + 1;
    await db.facts.put({ id: `FACT-${String(next).padStart(2, '0')}`, category: /\d/.test(newFact) ? 'METRIC' : 'PROJECT', claim: newFact.trim(), sourceSnippet: newFact.trim(), verified: true });
    setNewFact('');
  };

  const calibrate = async () => {
    const parts = samples.split(/\n\s*---\s*\n/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    await db.voiceProfiles.put(calibrateVoiceProfile(parts));
    setSamples('');
    flash('Voice saved. Drafts will follow it.');
  };

  const saveProfile = async () => {
    await patchSettings({
      userFullName: profile.userFullName.trim(),
      userEmail: profile.userEmail.trim(),
      userPhone: profile.userPhone?.trim(),
      preferredLocation: profile.preferredLocation?.trim(),
      userCollege: profile.userCollege.trim(),
      linkedinUrl: profile.linkedinUrl?.trim(),
      githubUrl: profile.githubUrl?.trim(),
      portfolioUrl: profile.portfolioUrl?.trim(),
    });
    flash('Profile saved.');
  };

  const exportAll = async () => {
    const dump: Record<string, unknown> = { exportedAt: new Date().toISOString(), app: 'hirivo' };
    for (const table of db.tables) if (table.name !== 'llmCache') dump[table.name] = await table.toArray();
    const settingsRows = dump.settings as UserSettings[];
    dump.settings = settingsRows.map(({ gmail, ...s }) => ({ ...s, groqApiKey: '', geminiApiKey: '', openrouterApiKey: '' }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `hirivo-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importAll = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dump = JSON.parse(await file.text());
      if (dump?.app !== 'hirivo') throw new Error('That file is not a Hirivo export.');
      if (!confirm('Import this backup? Matching items are replaced; your AI keys stay as they are.')) return;
      let rows = 0;
      for (const table of db.tables) {
        if (table.name === 'llmCache' || table.name === 'settings' || !Array.isArray(dump[table.name])) continue;
        await table.bulkPut(dump[table.name]);
        rows += dump[table.name].length;
      }
      const saved = Array.isArray(dump.settings) ? dump.settings[0] : undefined;
      if (saved) {
        const { groqApiKey, geminiApiKey, openrouterApiKey, id, gmail, ...rest } = saved;
        void groqApiKey, geminiApiKey, openrouterApiKey, id, gmail;
        await patchSettings(rest);
      }
      flash(`Imported ${rows} items from ${file.name}.`);
    } catch (err: any) {
      flash(err.message || 'Could not read that file.');
    }
  };

  const deleteAll = async () => {
    if (!confirm('Delete your resume, connections, outreach history, watchlist and keys from this computer? This cannot be undone.')) return;
    await Promise.all(db.tables.map((t) => t.clear()));
    if (typeof chrome !== 'undefined' && chrome.storage?.local) await chrome.storage.local.clear();
    location.reload();
  };

  const p = (k: keyof UserSettings) => ({
    value: (profile[k] as string | number | undefined) ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setProfile({ ...profile, [k]: e.target.value }),
  });

  const go = (to: SettingsPage | null) => {
    onPage(to);
    setNote(null);
    document.querySelector('.content')?.scrollTo({ top: 0 });
  };

  if (!page) {
    const hasKey = Boolean(settings.groqApiKey || settings.geminiApiKey || settings.openrouterApiKey);
    const item = (id: SettingsPage, icon: React.ReactNode, status: string, tone: 'good' | 'warn' | '' = '') => (
      <button key={id} type="button" className="setting" onClick={() => go(id)}>
        <span className="glyph">{icon}</span>
        <span className="h2 grow">{TITLE[id]}</span>
        <span className={`small ${tone || 'muted'} truncate`}>{status}</span>
        <ChevronRight className="muted" />
      </button>
    );
    return (
      <div className="view">
        <div className="view-head"><h1 className="title">Settings</h1><button className="linklike small" onClick={() => goTo('setup')}>Run setup again</button></div>
        <h2 className="group">About you</h2>
        <div className="settings">
          {item('resume', <FileText />, facts.length ? `${facts.length} facts` : 'Missing', facts.length ? '' : 'warn')}
          {item('profile', <UserRound />, settings.userFullName || 'Not filled in', settings.userFullName ? '' : 'warn')}
          {item('answers', <ClipboardList />, settings.noticePeriod || settings.authorizedCountries || settings.degree ? 'Saved' : 'For application forms')}
        </div>
        <h2 className="group">How Hirivo works for you</h2>
        <div className="settings">
          {item('automation', <Zap />, settings.autopilot?.enabled ? 'On' : 'Off', settings.autopilot?.enabled ? 'good' : '')}
          {item('gmail', <Mail />, settings.gmail ? (settings.gmail.needsReconnect ? 'Reconnect' : settings.gmail.email) : 'Not connected', settings.gmail?.needsReconnect ? 'warn' : '')}
          {item('ai', <KeyRound />, hasKey ? 'Connected' : 'Missing', hasKey ? '' : 'warn')}
        </div>
        <h2 className="group">This app</h2>
        <div className="settings">{item('app', <Palette />, settings.theme === 'light' ? 'Light' : settings.theme === 'system' ? 'System' : 'Dark')}</div>
      </div>
    );
  }

  return (
    <div className="view">
      <button className="back" onClick={() => go(null)}><ChevronLeft /> Settings</button>
      <h1 className="title">{TITLE[page]}</h1>
      {note && <Callout tone="ok">{note}</Callout>}
      <div className="stack page">
      {page === 'ai' && <AiKeys settings={settings} />}
      {page === 'automation' && <AutomationSettings settings={settings} />}
      {page === 'gmail' && <GmailSection settings={settings} />}
      {page === 'resume' && (<>
        <p className="small muted">Each achievement becomes a fact; the writer may only claim what these facts say.</p>
        {resumeFile && <p className="small">Saved file: <b>{resumeFile.name}</b> (attached automatically on application forms)</p>}
        <ResumeImport compact />
        <details>
          <summary className="small muted" style={{ cursor: 'pointer' }}>Or paste resume text</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <textarea rows={6} value={resumeText} onChange={(e) => setResumeText(e.target.value)} placeholder="Paste your resume text here…" />
            <button className="btn" onClick={saveResume} disabled={!resumeText.trim()}>Save and find facts</button>
          </div>
        </details>
        {facts.length > 0 && (
          <div className="list">
            {facts.map((f) => (
              <div key={f.id} className="list-item">
                <span className="fact">{f.id}</span>
                <span className="grow small">{f.claim}</span>
                <button className="btn icon sm ghost" title="Delete fact" onClick={() => db.facts.delete(f.id)}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="row">
          <input value={newFact} onChange={(e) => setNewFact(e.target.value)} placeholder="Add a fact: Cut API latency 40% with Redis" onKeyDown={(e) => e.key === 'Enter' && addFact()} />
          <button className="btn icon" title="Add fact" onClick={addFact}>
            <Plus size={14} />
          </button>
        </div>
      </>)}
      {page === 'profile' && (<>
        <p className="small muted">Signs your emails and fills application forms.</p>
        <div className="grid-2">
          <Field label="Full name"><input {...p('userFullName')} /></Field>
          <Field label="Email"><input type="email" {...p('userEmail')} /></Field>
          <Field label="Phone"><input type="tel" {...p('userPhone')} /></Field>
          <Field label="City"><input {...p('preferredLocation')} placeholder="Bengaluru" /></Field>
          <Field label="College"><input {...p('userCollege')} /></Field>
          <Field label="LinkedIn URL"><input type="url" {...p('linkedinUrl')} /></Field>
          <Field label="GitHub URL"><input type="url" {...p('githubUrl')} /></Field>
        </div>
        <Field label="Portfolio URL"><input type="url" {...p('portfolioUrl')} /></Field>
        <label className="row small">
          <input type="checkbox" checked={settings.autoFillForms !== false} onChange={(e) => patchSettings({ autoFillForms: e.target.checked })} />
          Fill Greenhouse, Lever, Ashby and Workable forms as soon as they open, and attach my resume
        </label>
        <button className="btn primary" onClick={saveProfile}>Save profile</button>
        <div className="divider" />
        <div className="h1">Your voice</div>
        <p className="small muted">Paste 2–5 emails you wrote yourself, separated by a line with ---. Drafts copy your sentence length, greeting and sign-off.</p>
        {voiceProfile && <Callout tone="ok">{voiceProfile.toneSummary}</Callout>}
        <textarea rows={4} value={samples} onChange={(e) => setSamples(e.target.value)} placeholder={'Hi Rahul,\n…\n---\nHey team,\n…'} />
        <button className="btn" onClick={calibrate} disabled={!samples.trim()}>Learn my voice</button>
      </>)}
      {page === 'answers' && (<>
        <p className="small muted">
          Saved once, used on every application form. Leave anything blank and Fill leaves that question for you; it never guesses a salary, a date or your visa status.
        </p>
        <div className="grid-2">
          <Field label="Current company"><input {...p('currentCompany')} /></Field>
          <Field label="Current title"><input {...p('currentTitle')} /></Field>
          <Field label="Degree"><input {...p('degree')} placeholder="B.Tech, Computer Science" /></Field>
          <Field label="Graduation year"><input {...p('graduationYear')} placeholder="2021" /></Field>
          <Field label="Country you live in"><input {...p('country')} placeholder="India" /></Field>
          <Field label="Can work without a visa in" hint="Comma-separated"><input {...p('authorizedCountries')} placeholder="India" /></Field>
          <Field label="Notice period"><input {...p('noticePeriod')} placeholder="30 days" /></Field>
          <Field label="Earliest start"><input {...p('earliestStart')} placeholder="Within 30 days" /></Field>
          <Field label="Current CTC"><input {...p('currentCtc')} placeholder="18 LPA" /></Field>
          <Field label="Expected CTC"><input {...p('expectedCtc')} placeholder="26 LPA" /></Field>
          <Field label="Languages you speak" hint="Comma-separated"><input {...p('languages')} placeholder="English, Hindi" /></Field>
          <Field label="Open to relocating">
            <select value={profile.willingToRelocate || ''} onChange={(e) => setProfile({ ...profile, willingToRelocate: (e.target.value || undefined) as UserSettings['willingToRelocate'] })}>
              <option value="">Ask me each time</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </Field>
        </div>
        <div className="grid-2">
          <Field label="Branch / major" hint="Blank: taken from your degree"><input {...p('major')} placeholder="Computer Science" /></Field>
          <Field label="CGPA" hint="Blank: read from your resume"><input {...p('cgpa')} placeholder="8.6/10" /></Field>
          <Field label="10th %"><input {...p('tenthPercent')} placeholder="92%" /></Field>
          <Field label="12th %"><input {...p('twelfthPercent')} placeholder="88%" /></Field>
          <Field label="State" hint="Blank: from your city"><input {...p('state')} placeholder="Karnataka" /></Field>
          <Field label="PIN code"><input inputMode="numeric" {...p('postalCode')} placeholder="560034" /></Field>
          <Field label="Expected stipend (₹/month)" hint="Blank: your minimum in Matches → Edit"><input inputMode="numeric" {...p('expectedStipend')} placeholder="15000" /></Field>
          <Field label="Can intern for (months)"><input type="number" min={1} max={24} {...p('availableMonths')} placeholder="6" /></Field>
        </div>
        <Field label="Address" hint="Only for forms that ask for it."><input {...p('address')} placeholder="Flat, street, area, city" /></Field>
        <Field label="How you usually find jobs" hint="Used for “How did you hear about us?” when Hirivo doesn't know where you found this one.">
          <input {...p('howDidYouHear')} placeholder="LinkedIn" />
        </Field>
        <label className="row small">
          <input type="checkbox" checked={!!profile.eeoDecline} onChange={(e) => setProfile({ ...profile, eeoDecline: e.target.checked })} />
          Answer diversity questions (gender, race, veteran, disability) with “Decline to self-identify”. Off: Fill leaves them for you.
        </label>
        <button className="btn primary" onClick={saveAnswers}>Save answers</button>
        <div className="divider" />
        <OpenQuestions max={50} />
        <SavedAnswersList />
      </>)}
      {page === 'app' && (<>
        <Segmented
          label="Theme"
          value={settings.theme || 'dark'}
          onChange={(theme) => patchSettings({ theme })}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
            { value: 'system', label: 'Match system' },
          ]}
        />
        <div className="divider" />
        <div className="h1">Privacy</div>
        <ul className="checklist">
          <li className="ok"><CheckCircle2 size={14} /><span>Everything is stored in this browser. There is no Hirivo server.</span></li>
          <li className="ok"><CheckCircle2 size={14} /><span>AI requests go straight from your browser to the provider you chose, with your key.</span></li>
          <li className="ok"><CheckCircle2 size={14} /><span>On LinkedIn, Hirivo reads only the page you have open, and only when you press a button. It never clicks, connects or sends.</span></li>
        </ul>
        <div className="row">
          <button className="btn" onClick={exportAll}><Download size={14} /> Export</button>
          <label className="btn">
            <Upload size={14} /> Import
            <input type="file" accept="application/json,.json" hidden onChange={importAll} />
          </label>
          <button className="btn danger" onClick={deleteAll}><Trash2 size={14} /> Delete everything</button>
        </div>
      </>)}
      </div>
    </div>
  );
}
