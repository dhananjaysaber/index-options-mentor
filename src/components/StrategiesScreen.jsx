import './StrategiesScreen.css';

// Spread is practice only for now. It has no daily loss limit in practice, so it can
// take every valid setup for data. This screen lists the rules; it never places an order.
const RULES = [
  ['Direction', 'Higher-timeframe trend and VWAP agree.'],
  ['Location', 'Previous day high or low, or the opening range.'],
  ['Confirmation', 'A candle closes beyond the level, volume is at least 2x average, and the retest holds. All three are required.'],
  ['Option-data veto', 'Skip the trade if call OI is still building at the level.']
];
const LEGS = [
  ['Bias up', 'Bull call spread', 'Buy the lower-strike call, sell the higher-strike call.'],
  ['Bias down', 'Bear put spread', 'Buy the higher-strike put, sell the lower-strike put.'],
  ['Sideways', 'No trade', 'Nothing is opened.']
];

export default function StrategiesScreen() {
  return <div className="fyers-ref-page strat-page">
    <div className="strat-title"><h1>Strategies</h1><p>13-Point and Scalp are on their own tabs. New strategies live here.</p></div>
    <section className="strat-card" aria-label="Spread strategy">
      <div className="strat-head">
        <div><span className="strat-eyebrow">STRATEGY</span><h2>Spread</h2></div>
        <span className="strat-pill">PRACTICE ONLY</span>
      </div>
      <p className="strat-note">Defined risk: the most you can lose is the net debit paid for the two legs.</p>
      <div className="strat-legs">{LEGS.map(([bias, name, how]) => <div className="strat-leg" key={bias}><span>{bias}</span><strong>{name}</strong><small>{how}</small></div>)}</div>
      <h3 className="strat-sub">ENTRY RULES · ALL REQUIRED</h3>
      <ol className="strat-rules">{RULES.map(([title, text], index) => <li key={title}><b>{index + 1}</b><div><strong>{title}</strong><span>{text}</span></div></li>)}</ol>
      <div className="strat-box"><strong>No daily loss limit in practice</strong><span>Every valid setup is taken so you have data. A loss limit will apply to real money only, decided later.</span></div>
      <div className="strat-status" role="status"><span>STATUS</span><strong>Not trading yet · practice engine pending</strong></div>
    </section>
  </div>;
}
