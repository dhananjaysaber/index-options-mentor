import './EntryFilters.css';
import './VersionsGuide.css';
import { VERSION_GROUPS, VERSION_COUNT, RETIRED_VERSIONS } from '../services/versionsGuide.js';

// A read-only page. It explains each Practice version in plain words so you can learn from the results.
export default function VersionsGuide() {
  return <div className="fyers-ref-page vg-page"><div className="entry-filters">
    <article className="ef-card"><header className="ef-head"><div><h2>Practice versions guide</h2>
      <p className="tm-help">{VERSION_COUNT} pretend-money tests run on their own all day when "Try every filter version as practice" is on. Each has its own rules. Real money is never touched. Each trade is saved with its version name, so you can compare them in Positions and the Journal. Judge each one after 5 to 10 trading days, against its baseline.</p></div></header></article>
    {VERSION_GROUPS.map(group => <article className="ef-card" key={group.title}>
      <header className="ef-head"><div><h2>{group.title}</h2></div></header>
      {group.versions.map(v => <section className="ef-row vg-row" key={v.key}>
        <div className="ef-text"><h3>{v.name}{v.isNew && <span className="vg-new">NEW</span>}</h3>
          <p className="tm-help"><b>Takes:</b> {v.takes}</p>
          <p className="tm-help"><b>Skips:</b> {v.skips}</p>
          <p className="tm-help"><b>Exit:</b> {v.exit}</p>
          <p className="tm-help"><b>You learn:</b> {v.learn}</p></div>
      </section>)}
    </article>)}
    <article className="ef-card vg-stopped">
      <header className="ef-head"><div><h2>Stopped on 20 Dec · what we learned</h2>
        <p className="tm-help">These no longer run, to keep the server fast. Their earlier trades are still in your Journal.</p></div></header>
      {RETIRED_VERSIONS.map(r => <section className="ef-row vg-row" key={r.title}>
        <div className="ef-text"><h3>{r.title}</h3>
          <p className="tm-help"><b>We learned:</b> {r.learned}</p></div>
      </section>)}
    </article>
  </div></div>;
}
