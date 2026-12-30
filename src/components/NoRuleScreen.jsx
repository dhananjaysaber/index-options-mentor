import NoRulePage from './NoRulePage.jsx';
import useNoRule from '../hooks/useNoRule.js';
import { expectedDailyMove } from '../services/noRuleView.js';

// The No Rule tab. Practice only; its trades are kept on the server apart from Positions and the Journal.
export default function NoRuleScreen({ snapshot, settings }) {
  const { norule, problem, busy, buying, message, history, buy, sell } = useNoRule(settings?.tradeAmount);
  const spot = norule?.nifty ?? snapshot?.market?.spot ?? null;
  const vix = Number.isFinite(Number(snapshot?.market?.vix)) ? Number(snapshot.market.vix) : null;
  const notice = !norule ? (problem || 'Waiting for the server’s practice status.') : message || norule.problem;
  return <NoRulePage snapshot={snapshot} nifty={spot} vix={vix} expectedMove={expectedDailyMove(spot, vix)} contracts={norule?.contracts}
    open={norule?.open || []} closed={norule?.closedToday || []} history={history} busy={busy} buying={buying} message={notice}
    onBuy={buy} onSell={sell} />;
}
