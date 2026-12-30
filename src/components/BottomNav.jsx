import { UiIcon } from './PremiumMarketTicker.jsx';
import './BottomNav.css';

// The six bottom tabs (No Rule now lives in the menu). A gold number on a tab's icon = trades open in that screen right now. No number = none open.
const Badge = ({ n }) => (n > 0 ? <b className="bn-badge" aria-label={`${n} open`}>{n > 99 ? '99+' : n}</b> : null);

export default function BottomNav({ view, strategyMode, counts, onTrade, onScalp, onStrategies, onJ, onPositions, onBtst }) {
  const tab = (active, onClick, icon, label, n) => (
    <button type="button" className={active ? 'active' : ''} aria-current={active ? 'page' : undefined} onClick={onClick}>
      <span className="premium-nav-icon" aria-hidden="true"><UiIcon name={icon} /><Badge n={n} /></span><span>{label}</span>
    </button>
  );
  return <nav className="premium-mobile-bottom-nav" aria-label="Primary trading navigation">
    {tab(view === 'dashboard' && strategyMode === 'core', onTrade, 'trade', 'Trade', counts.core)}
    {tab(view === 'dashboard' && strategyMode === 'scalp', onScalp, 'scalp', 'Scalp', counts.scalp)}
    {tab(view === 'strategies', onStrategies, 'strategies', 'Strategies', counts.spread)}
    {tab(view === 'jtrade', onJ, 'trade', 'J Trade', counts.j)}
    {tab(view === 'position', onPositions, 'positions', 'Positions', counts.all)}
    {tab(view === 'btst', onBtst, 'btst', 'BTST', counts.btst)}
  </nav>;
}
