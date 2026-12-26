import { SITE_COUNT } from '../../services/discover';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight, Check, ChevronLeft } from 'lucide-react';
import type { UserSettings } from '../../db';
import { patchSettings } from '../../db/settings';
import { allowAnySite, canReadAnySite } from '../../services/autopilot/client';
import { gmailConnected } from '../../services/gmail';
import type { GoTo } from '../App';
import { Callout } from '../ui';
import { AiKeys } from './AiKeys';
import { DailyLimits } from './AutopilotViews';
import { GmailSection } from './GmailSection';
import { ResumeImport } from './ResumeImport';
import { SearchForm } from './SearchCard';

// The key comes before the resume: with it the resume is read once, properly.
const STEPS = ['AI key', 'Resume', 'Search', 'Sending'] as const;

/** Four short steps, once. Each can be skipped and is found again under the same name in Settings. */
export function SetupView({ settings, hasKey, hasResume, goTo }: { settings: UserSettings; hasKey: boolean; hasResume: boolean; goTo: GoTo }) {
  const hasRoles = Boolean(settings.chosenRoles?.length || settings.targetRoles?.length);
  const [step, setStep] = useState(() => (!hasKey ? 0 : !hasResume ? 1 : !hasRoles ? 2 : 3));
  const [anySite, setAnySite] = useState(false);
  const gmail = useLiveQuery(() => gmailConnected(), [settings.gmail?.email, settings.gmail?.needsReconnect]);
  useEffect(() => void canReadAnySite().then(setAnySite), []);

  const done = [hasKey, hasResume, hasRoles, anySite];
  const finish = async () => {
    await patchSettings({ setupDone: true });
    goTo(hasResume && hasRoles ? 'matches' : 'home');
  };
  const next = () => (step === 3 ? finish() : setStep(step + 1));

  return (
    <div className="view setup">
      <ol className="stepper" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'now' : done[i] ? 'done' : ''}>
            <button type="button" onClick={() => setStep(i)} aria-current={i === step ? 'step' : undefined}><i>{done[i] && i !== step ? <Check /> : i + 1}</i>{s}</button>
          </li>
        ))}
      </ol>

      <div key={step} className="stack step fade-in">
        {step === 0 && (
          <>
            <h1 className="title">Give Hirivo a brain</h1>
            <p className="lede">A free Groq key takes about a minute. It reads your resume, scores jobs and writes your emails.</p>
            <AiKeys settings={settings} short />
          </>
        )}
        {step === 1 && (
          <>
            <h1 className="title">Add your resume</h1>
            <p className="lede">Every line Hirivo writes about you comes from here. It never makes anything up.</p>
            {!hasKey && <Callout tone="caution">Without an AI key the resume is read roughly. <button className="linklike" onClick={() => setStep(0)}>Add the key first</button></Callout>}
            <ResumeImport onDone={() => setStep(2)} />
          </>
        )}
        {step === 2 && (
          <>
            <h1 className="title">What are you looking for?</h1>
            <p className="lede">Pick a starting point, then adjust. Hirivo searches {SITE_COUNT} job sites for this through the day.</p>
            <SearchForm settings={settings} />
          </>
        )}
        {step === 3 && (
          <>
            <h1 className="title">How may Hirivo act for you?</h1>
            <p className="lede">Nothing is sent or submitted until you press Start on Home.</p>
            <section className="ask">
              <div className="row between"><div className="h2">Read company websites</div>{anySite ? <span className="small good">Allowed</span> : <button className="btn sm" onClick={async () => setAnySite(await allowAnySite())}>Allow</button>}</div>
              <p className="small muted">To find founders and hiring people, and their published work emails.</p>
            </section>
            <section className="ask">
              <div className="row between"><div className="h2">Send from your Gmail</div>{gmail && <span className="small good truncate">{gmail.email}</span>}</div>
              <p className="small muted">Needed for automatic emails. It uses your own Google app, so nobody else sees your mail. About 10 minutes, and you can do it later.</p>
              {!gmail && <details><summary className="small">Set it up now</summary><div style={{ marginTop: 10 }}><GmailSection settings={settings} /></div></details>}
            </section>
            <section className="ask"><DailyLimits settings={settings} /></section>
          </>
        )}
      </div>

      <div className="row between step-foot">
        {step > 0 ? <button className="btn ghost" onClick={() => setStep(step - 1)}><ChevronLeft /> Back</button> : <span />}
        <button className={done[step] || step === 3 ? 'btn primary lg' : 'btn lg'} onClick={next}>
          {step === 3 ? 'See my matches' : done[step] ? 'Continue' : 'Skip for now'} <ArrowRight />
        </button>
      </div>
    </div>
  );
}
