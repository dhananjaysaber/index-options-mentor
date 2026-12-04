import EntryFilters from './EntryFilters.jsx';
import LiveOrderPanel from './LiveOrderPanel.jsx';
import ServerPracticePanel from './ServerPracticePanel.jsx';
import SettingsMoneySwitch from './SettingsMoneySwitch.jsx';
import InfoTip from './InfoTip.jsx';
import MaxLotsField from './MaxLotsField.jsx';
import AppSignOutPanel from './AppSignOutPanel.jsx';
import ExecutionConnectionPanel from './ExecutionConnectionPanel.jsx';
import { useEffect, useId, useState } from 'react';

export default function SettingsPanel({ settings, onSave, terminal = false }) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sizingError, setSizingError] = useState('');
  const dirty = Object.keys({ ...settings, ...draft }).some(key => draft[key] !== settings[key]);

  useEffect(() => setDraft(settings), [settings]);

  function update(key, value) {
    setSaved(false);
    setDraft(current => ({ ...current, [key]: value }));
  }

  function save(fromAmount) {
    if (saving) return;
    const amount = Number(draft.tradeAmount);
    if (!Number.isSafeInteger(Math.floor(amount * 100)) || amount < 1) {
      setSizingError('Enter an amount of at least ₹1.');
      return;
    }
    setSizingError('');
    const clean = {
      ...draft,
      // A new phone's starting amount is never sent to the server until it is saved here.
      tradeAmountChosen: Boolean(settings.tradeAmountChosen || fromAmount === true || Number(draft.tradeAmount) !== Number(settings.tradeAmount)),
      capital: Math.max(10000, Number(draft.capital) || 50000),
      riskPct: Math.max(0.1, Math.min(10, Number(draft.riskPct) || 1)),
      tradeAmount: Math.floor(amount * 100) / 100
    };

    setSaving(true);
    setSaved(false);
    onSave(clean);
    setDraft(clean);

    window.setTimeout(() => {
      setSaving(false);
      setSaved(true);
    }, 550);
  }

  return (
    <section className="settings-page panel">
      <SettingsMoneySwitch />
      <Fold id="settings-amount" title="Trade amount" copy="How much to use for each trade, and Maximum lots">
        {terminal ? <>
          <TStep n={1} title="Amount per trade" help="Enter the amount you want to use for each trade.">
            <div className="tm-inputs">
              <label className="tm-field"><span>Amount per trade (₹)</span><input className="tm-amount" type="number" min="1" step="100" value={draft.tradeAmount} onChange={e => update('tradeAmount', e.target.value)} /></label>
              <button type="button" className="tm-primary" onClick={() => save(true)} disabled={saving}>{saving ? 'Saving…' : saved ? 'Saved' : 'Save'}</button>
            </div>
            <p className="tm-help">{sizingError || `Saved on this device: ₹${Number(settings.tradeAmount).toLocaleString('en-IN')} per trade. Charges are extra. One trade open at a time.`}</p>
          </TStep>
          <TStep n={2} title="Maximum lots" help="Set the most lots a single trade can buy."><MaxLotsField /></TStep>
          <TStep n={3} title="Capital and risk" help="Used for risk calculations and checks.">
            <div className="tm-inputs">
              <label className="tm-field"><span>Capital</span><input type="number" min="10000" step="5000" value={draft.capital} onChange={e => update('capital', e.target.value)} /></label>
              <label className="tm-field"><span>Risk %</span><input type="number" min="0.1" max="10" step="0.1" value={draft.riskPct} onChange={e => update('riskPct', e.target.value)} /></label>
              <button type="button" className="tm-primary" onClick={() => save(false)} disabled={saving}>{saving ? 'Saving…' : saved ? 'Saved' : 'Save'}</button>
            </div>
          </TStep>
        </> : <>
        <div className="settings-grid">
        <SettingsCard title="Trade amount and account settings" copy="Enter your amount, then tap Save settings." info="Mentor uses the selected option price and its exchange lot size to buy whole lots within this amount. A trade is skipped when the amount cannot cover one lot.">
          <Field label="Capital" hint="Used for risk calculations.">
            <input type="number" min="10000" step="5000" value={draft.capital} onChange={e => update('capital', e.target.value)} />
          </Field>
          <Field label="Risk %" hint="Used to check risk.">
            <input type="number" min="0.1" max="10" step="0.1" value={draft.riskPct} onChange={e => update('riskPct', e.target.value)} />
          </Field>
          <Field label="Amount per trade (₹)" hint="Charges are extra. Your server buys whole lots that fit in this amount, up to your Maximum lots. One trade open at a time.">
            <input type="number" min="1" step="100" value={draft.tradeAmount} onChange={e => update('tradeAmount', e.target.value)} />
          </Field>
          <MaxLotsField />
          {sizingError && <p role="alert">{sizingError}</p>}
        </SettingsCard>
        </div>
      <div className="settings-actions">
        <button type="button" className={`settings-save-btn ${saving ? 'is-saving' : saved ? 'is-saved' : ''}`} onClick={() => save(true)} disabled={saving}>
          {saving && <span className="settings-save-spinner" aria-hidden="true" />}
          <span>{saving ? 'Saving…' : saved ? 'Saved' : 'Save settings'}</span>
        </button>
        <span className={saved ? 'settings-success-copy' : ''}>{saved ? 'Saved.' : 'Saved on this device.'}</span>
      </div>
        </>}
      </Fold>
      <Fold id="settings-practice" title="Practice" copy="Pretend money. No order goes to FYERS">
        <ServerPracticePanel terminal={terminal} extra={terminal ? <ExecutionConnectionPanel terminal /> : null} tradeAmount={settings.tradeAmount} chosen={Boolean(settings.tradeAmountChosen)} unsaved={Number(draft.tradeAmount) !== Number(settings.tradeAmount)} />
      </Fold>
      <Fold id="settings-filters" title="Tested entry filters" copy="Optional extra checks before an automatic buy">
        <EntryFilters />
      </Fold>
      <Fold id="settings-real" title="Real money" copy="Real orders, trades and connection checks">
        <LiveOrderPanel terminal={terminal} tradeAmount={settings.tradeAmount} chosen={Boolean(settings.tradeAmountChosen)} unsaved={Number(draft.tradeAmount) !== Number(settings.tradeAmount)} />
        {!terminal && <ExecutionConnectionPanel />}
      </Fold>
      <Fold id="settings-more" title="More settings" copy="App paper switches, rules and sign out">
        <div className="settings-grid">
        <SettingsCard title="Test recording and research" copy="Automatic buying and selling are done by your server." info="The Trade and Scalp screens now use Server practice. This app does not buy or sell by itself. Server and real-money automatic buying have their own switches in their own sections.">
          <Toggle checked={draft.mentorAutoOpen} onChange={value => update('mentorAutoOpen', value)} title="Score 60+ Test recording" copy="Records test trades only. Not your trades." info="The Score 60+ Test saves its own pretend records for comparison. It never places a practice or real order." />
          <Toggle checked={draft.controlledResearch} onChange={value => update('controlledResearch', value)} title="4/5 controlled research" copy="Tracks 4/5 setups." info="Track 4/5 mandatory + at least 7/8 confirmation setups when hard safety gates still pass." />
          <Toggle checked={draft.experimentalResearch} onChange={value => update('experimentalResearch', value)} title="3/5 experimental research" copy="Tracks 3/5 setups. Research only." info="Track 3/5 mandatory + at least 6/8 confirmation setups when hard safety gates still pass. Research only." />
        </SettingsCard>

        <SettingsCard title="Copy trade details (manual trading)" copy="Text only. No order is sent." info="Optional: copy Mentor’s plan as text. This does not fill in a FYERS order form.">
          <Toggle checked={draft.liveHandoffEnabled !== false} onChange={value => update('liveHandoffEnabled', value)} title="Show live handoff" copy="Shows trade details to copy." info="Show the current symbol, quantity, reference price, NIFTY stop and target. Copy saves these details to your clipboard; Open FYERS opens its website." />
          <div className="settings-note">You place and manage copied trades in FYERS. Buttons under Real money send a real order with one tap.</div>
        </SettingsCard>

        <SettingsCard title="Rules Mentor always checks" copy="Automatic trades follow these too.">
          <div className="locked-rules">
            <span>Live regular-session data</span>
            <span>Completed 5-minute confirmation</span>
            <span>Retest held</span>
            <span>Defined structural invalidation</span>
            <span>Risk / entry freshness gate</span>
            <span>Option liquidity gate</span>
            <span>R:R at least 1:1</span>
            <span>Confluence at least 80 for research positions</span>
          </div>
        </SettingsCard>
        </div>
      <div className="settings-actions">
        <button type="button" className={`settings-save-btn ${saving ? 'is-saving' : saved ? 'is-saved' : ''}`} onClick={() => save(false)} disabled={saving}>
          {saving && <span className="settings-save-spinner" aria-hidden="true" />}
          <span>{saving ? 'Saving…' : saved ? 'Saved' : 'Save settings'}</span>
        </button>
        <span className={saved ? 'settings-success-copy' : ''}>{saved ? 'Saved.' : 'Saved on this device.'}</span>
      </div>
        <AppSignOutPanel />
      </Fold>
    </section>
  );
}

// Closed sections stay loaded, so their checks keep running.
function Fold({ id, title, copy, children }) {
  return <details className="settings-fold" id={id}>
    <summary><strong>{title}</strong><small>{copy}</small></summary>
    <div className="settings-fold-body">{children}</div>
  </details>;
}

function TStep({ n, title, help, children }) {
  return <section className="tm-step"><span className="tm-badge" aria-hidden="true">{n}</span><div className="tm-step-text"><h3>{title}</h3><p className="tm-help">{help}</p></div><div className="tm-step-control">{children}</div></section>;
}

function SettingsCard({ title, copy, info, children }) {
  return (
    <article className="settings-card">
      <div className="settings-card-head"><h2>{title}{info && <InfoTip label={`About ${title}`}>{info}</InfoTip>}</h2><p>{copy}</p></div>
      <div className="settings-card-body">{children}</div>
    </article>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="settings-field">
      <span><strong>{label}</strong><small>{hint}</small></span>
      {children}
    </label>
  );
}

// The label names its switch, so tapping the "i" never flips it.
function Toggle({ checked, onChange, title, copy, info }) {
  const id = useId();
  return (
    <label className="settings-toggle-row" htmlFor={id}>
      <span><strong>{title}{info && <InfoTip label={`About ${title}`}>{info}</InfoTip>}</strong><small>{copy}</small></span>
      <input id={id} type="checkbox" aria-label={title} checked={Boolean(checked)} onChange={e => onChange(e.target.checked)} />
      <i aria-hidden="true" />
    </label>
  );
}
