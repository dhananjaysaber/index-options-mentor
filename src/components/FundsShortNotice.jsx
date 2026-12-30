import './FundsShortNotice.css';
import { fundsShortView } from '../services/fundsShort.js';

/** Shown above the Buy button when a real-money buy was refused because FYERS showed too little available money. */
export default function FundsShortNotice({ status, strategy }) {
  const view = fundsShortView(status, strategy);
  if (!view) return null;
  return <section className="fs-note" role="alert" aria-label="Not enough funds">
    <div className="fs-head"><span className="fs-icon" aria-hidden="true">!</span><div><strong>{view.title}</strong><small>{view.summary}</small></div></div>
    <dl className="fs-rows">{view.rows.map(([name, value]) => <div key={name} className={name === 'Short by' ? 'fs-short' : ''}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <p className="fs-what">WHAT TO DO</p>
    <ol className="fs-steps">{view.steps.map(step => <li key={step}>{step}</li>)}</ol>
  </section>;
}
