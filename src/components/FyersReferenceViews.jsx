import FundsShortNotice from './FundsShortNotice.jsx';
import { useState, useEffect } from 'react';
import { classifyResearchSetup, calculateSimulationSizing } from '../engine/researchStrategy.js';
import { scalpScreenStop } from '../engine/scalpPremiumEstimate.js';
import { calculateTradeAmountSizing } from '../engine/tradeAmount.js';
import TraderMarketPanel from './TraderMarketPanel.jsx';
import NiftyStrategyChart from './NiftyStrategyChart.jsx';
import ServerTradeCard from './ServerTradeCard.jsx';
import PositionsBoard from './PositionsBoard.jsx';
import { PageGear, MoneyChips, GearRow, GearSwitch, ExportCsv } from './PageTools.jsx';
import { boardGroups, gainOf } from '../services/positionsBoard.js';
import { tradeFor } from '../services/mainScreenPractice.js';
import { coreScreenRule } from './CoreQuickActions.jsx';
import { limitEstimate } from '../services/maxLots.js';
import MentorWorkflow from './MentorWorkflow.jsx';
import SetupCard from './SetupCard.jsx';
import { scalpApproval, coreApproval, moneyRow, stopOnRightSide, lockedWord } from '../services/approval.js';
import CoreQuickActions from './CoreQuickActions.jsx';
import PositionAlertBanner from './PositionAlertBanner.jsx';
import { chartPosition } from '../services/serverTradeDetails.js';
import LivePositionPanel from './LivePositionPanel.jsx';
import { freshOptionMark } from '../services/optionQuoteFreshness.js';
import JournalSummary from './JournalSummary.jsx';
import History, { dedupeHistory, TradeRows, VersionSummary } from './History.jsx';
import PositionsDayCard from './PositionsDayCard.jsx';
import { dayBreakdown, DAY_ROWS } from '../services/positionsDay.js';
import { journalPeriod, filterJournal, strategyFilters, SOURCE_FILTERS, TAG_FILTERS, isScalpRecord, isSpreadRecord, isJRecord, moneyType, sourceName, totalGroup, todaysPositions } from '../services/journalFilters.js';
import JournalInsights from './JournalInsights.jsx';
import { FiltersPage, FilterButton, ActiveChips } from './FiltersPage.jsx';
import { loadRemotePage, loadAllRemoteTrades } from '../services/tradeJournal.js';
import { useKeptFilters } from '../services/keptFilters.js';
import { VersionBoard } from './VersionBoard.jsx';
import { DEFAULT_FILTERS, POSITIONS_DEFAULTS, applyFilters, dateRange, istDay, sortTrades, positionsSummary, positionsClosedRows, positionsSpreadRows } from '../services/filterSheet.js';
import DesktopJournal from './DesktopJournal.jsx';
import SettingsScreen from './SettingsScreen.jsx';
import useDesktop from '../hooks/useDesktop.js';
import useSpreadStatus from '../hooks/useSpreadStatus.js';
import SpreadCard from './SpreadCard.jsx';
import SpreadClosedRows from './SpreadToday.jsx';
import useJStatus from '../hooks/useJStatus.js';
import JCard from './JCard.jsx';

import { countedTrades, resultExclusion } from '../engine/researchHours.js';

const fmt = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
  ? Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '—';
const money = value => '₹' + fmt(value);
const positive = value => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const count = (rows, test) => rows.filter(test).length;
const pretty = value => String(value || '').replaceAll('_', ' ').toUpperCase();
const suffix = value => value == null ? '—' : String(value);

function Value({ label, value, tone = '' }) {
  return <div className={'fyers-ref-value ' + tone}><span>{label}</span><strong>{value}</strong></div>;
}
function SectionHead({ title, aside }) {
  return <div className="fyers-ref-section-head"><span>{title}</span><strong>{aside}</strong></div>;
}
const SHORT_GATE_LABELS = { chop:'Chop', trend:'Trend', vwap:'VWAP', risk:'Risk', liquidity:'Liquidity', orb:'ORB', close:'Close', retest:'Retest', pd:'PD', volume:'Vol', momentum:'Mom', htf:'HTF', time:'Time' };
function ParamLabel({ row }) {
  return <span title={row?.label || row?.id || ''}>{SHORT_GATE_LABELS[row?.id] || row?.label || pretty(row?.id)}</span>;
}
function ParamTone(row) {
  if (row?.mandatory) return row.gatePassed ? 'pass' : 'fail';
  return row?.status === 'green' ? 'pass' : row?.status === 'amber' ? 'partial' : 'fail';
}
function Dots({ rows, compact = false }) {
  return <div className={compact ? 'fyers-ref-dots confirmations' : 'fyers-ref-dots mandatory'}>
    {rows.map(row => <div className={'fyers-ref-dot ' + ParamTone(row)} key={row.id || row.label}>
      {compact && <i aria-hidden="true" />}
      <ParamLabel row={row} />
      <strong>{row?.mandatory ? (row.gatePassed ? 'PASS' : 'WAIT') : (row.status === 'green' ? 'PASS' : row.status === 'amber' ? 'PART' : 'WAIT')}</strong>
    </div>)}
  </div>;
}
export function FyersMarketContext({ snapshot }) {
  const market = snapshot?.market || {};
  const values = [['VIX',market.vix],['OI PCR',market.putCallOiRatio],['5m ATR',market.atr5],['Retest',snapshot?.setup?.retestStatus || '—']];
  const levels = [['PDH',market.pdh],['PDL',market.pdl],['ORH',market.orh],['ORL',market.orl],['VWAP',market.vwap]];
  return <section className="fyers-ref-card fyers-ref-context">
    <SectionHead title="LIVE MARKET CONTEXT" />
    <div className="fyers-ref-context-grid top">{values.map(([label,value])=><Value key={label} label={label} value={typeof value === 'number' ? fmt(value) : suffix(value)} tone={label === 'Retest' && value === 'HELD' ? 'positive' : ''}/>)}</div>
    <div className="fyers-ref-context-grid bottom">{levels.map(([label,value])=><Value key={label} label={label} value={fmt(value)}/>)}</div>
  </section>;
}
function FyersCoreDecision({ snapshot, liveQuote, settings, onDetail, onTicket, marketDataReady, mode, serverPlan, server, check, corePosition }) {
  const s = snapshot || {};
  const classification = classifyResearchSetup(snapshot);
  const mandatory = (s.parameters || []).filter(row => row.mandatory);
  const confirms = (s.parameters || []).filter(row => !row.mandatory);
  const option = s.option || {};
  const decision = s.decision || {};
  const sizing = { ...calculateSimulationSizing(snapshot, settings, liveQuote), ...(serverPlan ? { lots:serverPlan.lots, quantity:serverPlan.quantity, premiumCost:serverPlan.premiumCost } : {}) };
  const quotePrice = liveQuote && liveQuote.optionSymbol === option.symbol ? positive(liveQuote.optionPrice) : null;
  const entry = quotePrice ?? positive(option.ltp);
  const qualified = Boolean(classification.eligible && marketDataReady);
  const direction = option.optionType || decision.side || '—';
  const action = direction === 'PE' ? 'BUY PE' : direction === 'CE' ? 'BUY CE' : 'WATCH';
  const held = tradeFor(server.trades, 'CORE') || (corePosition ? { strategy: 'CORE', real: false } : null);
  const approval = coreApproval({ snapshot, classification, status: server.status, held, buying: server.pending.CORE === 'buy', check, marketDataReady, entry, stopPremium: option.estimatedPremiumStop, targetPremium: option.estimatedPremiumTarget, quantity: sizing?.quantity });
  const risk = moneyRow({ entry, stop: option.estimatedPremiumStop, target: option.estimatedPremiumTarget, quantity: sizing?.quantity });
  const rupees = value => (value === null || value === undefined ? '—' : '₹' + Math.round(Math.abs(value)).toLocaleString('en-IN'));
  const rr = Number.isFinite(Number(decision.rr)) && decision.rr != null ? Number(decision.rr) : (risk?.rr ?? null);
  return <SetupCard approval={approval} label="13-point decision" action={action} score={Number.isFinite(Number(decision.score)) && decision.score != null ? decision.score : '—'} onDetail={onDetail} message={corePosition ? null : server.messages.CORE}
    contract={`${option.symbol || 'Waiting for FYERS option'} · Lots ${sizing?.lots || '—'} · Qty ${sizing?.quantity || '—'}`}
    moneyRow={<><Value label="Entry" value={money(entry)} /><Value label="Risk" value={risk ? '−' + rupees(risk.risk) : '—'} tone="danger" /><Value label="Reward" value={risk && risk.reward !== null ? '+' + rupees(risk.reward) : '—'} tone="positive" /><Value label="R:R" value={rr === null ? '—' : rr.toFixed(1) + (rr < 1 ? ' · needs 1.0' : '')} tone={rr !== null && rr < 1 ? 'danger' : ''} /></>}
    line={`Stop ${money(option.estimatedPremiumStop)} · Target ${money(option.estimatedPremiumTarget)} · NIFTY invalidation ${fmt(s.structure?.underlyingStop)} · NIFTY target ${fmt(s.structure?.underlyingTarget)} · Premium cost ${money(sizing?.premiumCost)}`}>
    {mode === 'advanced' && <><SectionHead title="MANDATORY · HARD SAFETY" aside={String(classification.mandatoryPassCount ?? 0) + '/5'} />
    <Dots rows={mandatory}/>
    <SectionHead title="CONFIRMATIONS" aside={String(classification.confirmationPassCount ?? 0) + '/8'} />
    <Dots rows={confirms} compact /></>}
    <div className="fyers-ref-review-link"><button type="button" onClick={onTicket} disabled={!option?.symbol}>Review trade ticket · text only</button></div>
  </SetupCard>;
}
function Pnl({ position, quote }) {
  if (!position) return <span className="fyers-ref-muted">No position · watching</span>;
  // Never present a stored paper-option price as a currently realisable profit.
  const last = freshOptionMark(quote, position.symbol)?.price ?? null;
  const entry = positive(position.entry);
  const pnl = last != null && entry != null ? (last - entry) * Number(position.quantity || 0) : null;
  return <strong title={pnl == null ? 'Option quote is stale or missing. Previous profit is not live.' : 'Estimated paper P&L at last-traded price, before charges; not a guaranteed broker fill.'} className={pnl == null ? '' : pnl >= 0 ? 'positive' : 'danger'}>{pnl == null ? '—' : (pnl >= 0 ? '+' : '−') + money(Math.abs(pnl))}</strong>;
}
function FyersPositionStrip({ corePosition, scalpPosition, coreMentor, scalpMentor, history, liveQuote, onOpen, onExit, server }) {
  const [tab,setTab] = useState('open');
  const todayAll = countedTrades(dedupeHistory(history)).filter(row=>row.closedAt && new Date(row.closedAt).toDateString()===new Date().toDateString());
  // The same rule as the Positions screen: your own trades are counted; practice versions and the two tests are shown apart,
  // because they copy the same setup (a test can even save one trade twice) and would be counted twice.
  const isVersion = row => Boolean(row?.paperVariant), isTest = row => String(totalGroup(row)).startsWith('research');
  const today = todayAll.filter(row=>!isVersion(row)&&!isTest(row)), versionRows = todayAll.filter(isVersion), testRows = todayAll.filter(isTest);
  const tradeRow = (row,index)=><div className="fyers-ref-list-row" key={row.id||index}><strong>{row.symbol}</strong><span>{isJRecord(row)?'J Strategy':isSpreadRecord(row)?'Spread':isScalpRecord(row)?'Scalp':'13-Point'} · {(typeof row.paperVariant==='string'&&row.paperVariant?row.paperVariant:sourceName(row)).toUpperCase()} · {moneyType(row).toUpperCase()}</span>{resultExclusion(row) ? <span>{resultExclusion(row)} · not counted</span> : <span className={Number(row.pnl)>=0?'positive':'danger'}>{Number(row.pnl)>=0?'+':'−'}{money(Math.abs(Number(row.pnl)||0))}</span>}</div>;
  const alerts = [['13-POINT',corePosition,coreMentor],['SCALP',scalpPosition,scalpMentor]].filter(([,position,mentor])=>position && mentor?.alertLevel && mentor.alertLevel!=='none');
  const core = corePosition, scalp = scalpPosition;
  const rows = [['13-POINT',core,'core'],['SCALP',scalp,'scalp']];
  return <section className="fyers-ref-card fyers-ref-position-strip">
    <div className="fyers-ref-position-head">
      <div role="tablist" aria-label="Positions, trades and alerts">{[['open','Open positions',Number(Boolean(core)) + Number(Boolean(scalp)) + server.trades.length],['today',"Today's trades",today.length],['alerts','Alerts',alerts.length]].map(([id,text,total])=><button type="button" role="tab" aria-selected={tab===id} className={tab===id?'active':''} onClick={()=>setTab(id)} key={id}>{text} · {total}</button>)}</div>
      <button type="button" className="fyers-ref-open-all" onClick={onOpen}>All positions ›</button>
    </div>
    {tab==='today' && <>
      {today.length ? today.map(tradeRow) : <p className="fyers-ref-list-empty">No completed trades of your own today.</p>}
      {versionRows.length>0 && <><p className="fyers-ref-list-empty">Practice versions · {versionRows.length} (copies of the same setups, not in your count)</p>{versionRows.map(tradeRow)}</>}
      {testRows.length>0 && <><p className="fyers-ref-list-empty">Test records · {testRows.length} (Score 60+ and 72+ tests can save the same trade, not in your count)</p>{testRows.map(tradeRow)}</>}
    </>}
    {tab==='alerts' && (alerts.length ? alerts.map(([name,position,mentor])=><div className="fyers-ref-list-row" key={name}><strong>{mentor.title}</strong><span>{name} · {position.symbol}</span><span>{mentor.reason || mentor.copy || ''}</span></div>) : <p className="fyers-ref-list-empty">No alerts for open practice positions.</p>)}
    {tab==='open' && <><div className="fyers-ref-position-columns"><span>Instrument</span><span>Strategy</span><span>Qty</span><span>Entry</span><span>Fresh LTP</span><span>Est. P&L</span><span></span></div>
    {rows.map(([name,position,strategy])=>{
      const mark = position ? freshOptionMark(liveQuote, position.symbol) : null;
      const held = tradeFor(server.trades, strategy === 'core' ? 'CORE' : 'SCALP');
      if (!position && held) {
        const gain = held.entry != null && held.lastPrice != null ? (held.lastPrice - held.entry) * held.quantity : null;
        return <div className="fyers-ref-position-row" key={strategy}>
          <strong>{held.symbol}</strong><span>{name + (held.real ? ' · REAL MONEY' : ' · SERVER PRACTICE')}</span><span>{held.quantity ?? '—'}</span><span>{held.entry != null ? money(held.entry) : '—'}</span>
          <span title="The price your server saw last">{held.lastPrice != null ? money(held.lastPrice) : '—'}</span>
          <strong className={gain == null ? '' : gain >= 0 ? 'positive' : 'danger'}>{gain == null ? '—' : (gain >= 0 ? '+' : '−') + money(Math.abs(gain))}</strong>
          <button type="button" disabled={held.selling || held.entry == null} onClick={() => server.sell(held)}>{held.real ? 'REAL SELL' : 'PRACTICE SELL'}</button>
        </div>;
      }
      return <div className="fyers-ref-position-row" key={strategy}>
      <strong>{position?.symbol || name + ' slot'}</strong><span>{position ? name + ' · ' + (position.initiatedBy || 'PAPER') : 'No position · watching'}</span>
      <span>{position?.quantity ?? '—'}</span><span>{position ? money(position.entry) : '—'}</span>
      <span title={position && !mark ? 'Stale or missing option quote; previous LTP is not live' : 'Current option last-traded price, not executable bid'}>{position ? mark ? money(mark.price) : '—' : '—'}</span><Pnl position={position} quote={liveQuote}/>
      <button type="button" disabled={!position} title="Simulation only. This button does not submit a FYERS sell order." onClick={() => onExit(strategy, { closedBy:'USER', reasonCode:'MANUAL_EXIT', reason:'Manual simulated exit from positions table.' })}>PRACTICE SELL</button>
    </div>})}</>}
  </section>;
}
export function FyersCoreTrade({ snapshot, liveQuote, settings, mode, marketDataReady, corePosition, scalpPosition, coreMentor, scalpMentor, history, onExit, onNavigate, alertsEnabled, server }) {
  const screen = coreScreenRule(snapshot, marketDataReady);
  const check = server.check('CORE', screen);
  return <div className="fyers-ref-page fyers-ref-core">
    <div className="fyers-ref-trade-grid">
      <div className="fyers-ref-chart-column">
        <div className="fyers-ref-chart"><TraderMarketPanel snapshot={snapshot} availableTimeframes={['3','5','15']} position={chartPosition(tradeFor(server.trades,'CORE')) || corePosition} /></div>
        <div className="fyers-ref-livepath"><MentorWorkflow snapshot={snapshot}/></div>
        <div className="fyers-ref-desktop-positions"><FyersPositionStrip corePosition={corePosition} scalpPosition={scalpPosition} coreMentor={coreMentor} scalpMentor={scalpMentor} history={history} liveQuote={liveQuote} onOpen={()=>onNavigate('position')} onExit={onExit} server={server}/></div>
      </div>
      <div className="fyers-ref-decision-column">
        {server.trades.filter(trade=>trade.strategy==='CORE').map(trade=><ServerTradeCard key={trade.id} trade={trade} server={server}/>)}
        {corePosition && <PositionAlertBanner position={corePosition} mentor={coreMentor} alertsEnabled={alertsEnabled} onExit={meta=>onExit('core',{...meta,closedBy:'USER'})}/>}
        <FyersCoreDecision snapshot={snapshot} liveQuote={liveQuote} settings={settings} marketDataReady={marketDataReady} mode={mode} onDetail={()=>onNavigate('detail')} onTicket={()=>onNavigate('ticket')} serverPlan={check.plan} server={server} check={check} corePosition={corePosition}/>
        <FyersMarketContext snapshot={snapshot}/>
        {corePosition && <LivePositionPanel position={corePosition} onExit={meta=>onExit('core',meta)} history={history} snapshot={snapshot}/>}
        {!corePosition && <FundsShortNotice status={server.status} strategy="CORE"/>}
        <div className="fyers-ref-actions">

          <CoreQuickActions snapshot={snapshot} marketDataReady={marketDataReady} position={corePosition} onExit={meta=>onExit('core',meta)} server={server}/>
        </div>
      </div>
    </div>
  </div>;
}
export function FyersScalpTrade({ snapshot, evaluation, position, corePosition, positionMentor, marketDataReady, settings, liveQuote, history, alertsEnabled, coreMentor, onExit, onNavigate, server }) {
  const ev = evaluation || {};
  const checks = Array.isArray(ev.checks) ? ev.checks : [];
  const option = snapshot?.option || {};
  const price = liveQuote && liveQuote.optionSymbol === option.symbol ? positive(liveQuote.optionPrice) : positive(option.ltp);
  const sizing = calculateTradeAmountSizing(settings, price, Number(option.lotSize));
  const selectedSide = ['CE', 'PE'].includes(ev.side) ? ev.side : null;
  const scalpStop = scalpScreenStop({ price, niftySpot: ev.spot, niftyStop: ev.stop, option });
  // This screen's own Scalp rule is unchanged; the server then checks the price and size.
  // The buy unlocks only when the Mentor approves: the automatic Scalp rule, with the stop on the right side of the price.
  const screen = { ready: Boolean(marketDataReady && ev.eligible && selectedSide && stopOnRightSide(selectedSide, ev.spot, ev.stop)), side: selectedSide };
  const check = server.check('SCALP', screen);
  const held = tradeFor(server.trades, 'SCALP');
  const buying = server.pending.SCALP === 'buy';
  const word = server.real ? 'REAL' : 'PRACTICE';
  const sellWord = held ? (held.real ? 'REAL' : 'PRACTICE') : position ? 'PRACTICE' : word;
  const buyName = server.real ? 'Real-money buy' : 'Practice buy';
  const ready = !check.blocked && !buying;
  const shown = check.plan ? { lots:check.plan.lots, quantity:check.plan.quantity, premiumCost:check.plan.premiumCost } : limitEstimate(sizing, server.status?.settings?.maxLots, Number(option.lotSize));
  const approval = scalpApproval({ ev, status: server.status, held, buying, check, marketDataReady });
  const risk = moneyRow({ entry: price, stop: scalpStop, quantity: shown.quantity, oneR: true });
  const rupees = value => (value === null || value === undefined ? '—' : '₹' + Math.round(value).toLocaleString('en-IN'));
  function manual() { server.buy('SCALP', screen); }
  function sell() {
    if (held) server.sell(held);
    else onExit('scalp',{closedBy:'USER',reasonCode:'MANUAL_EXIT',reason:'Manual scalp exit'});
  }
  return <div className="fyers-ref-page fyers-ref-scalp">
    <div className="fyers-ref-scalp-grid">
      <div className="fyers-ref-chart-column">
        <section className="fyers-ref-card fyers-ref-scalp-chart"><NiftyStrategyChart snapshot={snapshot} position={chartPosition(tradeFor(server.trades,'SCALP')) || position} defaultTimeframe="3" scalp={ev} strategyNote="5m context · 3m execution" availableTimeframes={['3','5']} /></section>
        <div className="fyers-ref-desktop-positions"><FyersPositionStrip corePosition={corePosition} scalpPosition={position} coreMentor={coreMentor} scalpMentor={positionMentor} history={history} liveQuote={liveQuote} onOpen={()=>onNavigate('position')} onExit={onExit} server={server}/></div>
      </div>
      <div className="fyers-ref-decision-column">
        {server.trades.filter(trade=>trade.strategy==='SCALP').map(trade=><ServerTradeCard key={trade.id} trade={trade} server={server}/>)}
        {position && <><PositionAlertBanner position={position} mentor={positionMentor} alertsEnabled={alertsEnabled} onExit={meta=>onExit('scalp',{...meta,closedBy:'USER'})}/><LivePositionPanel position={position} onExit={meta=>onExit('scalp',meta)} history={history} snapshot={snapshot}/></>}
        <SetupCard approval={approval} label="Scalp decision" action={selectedSide ? `BUY ${selectedSide}` : 'WATCH'} contract={option.symbol || 'Waiting for candidate'} score={Number.isFinite(ev.score) ? ev.score : '—'} message={server.messages.SCALP}
          moneyRow={<><Value label="Entry" value={money(price)}/><Value label="Est. stop" value={money(scalpStop)} tone="danger"/><Value label="NIFTY target 1R" value={fmt(ev.target)} tone="positive"/><Value label="Max hold" value="12 min"/><Value label="Risk (est.)" value={risk ? '−' + rupees(risk.risk) : '—'} tone="danger"/><Value label="Reward 1R (est.)" value={risk ? '+' + rupees(risk.reward) : '—'} tone="positive"/><Value label="R:R" value="1.0"/><Value label="Cost" value={money(shown.premiumCost)}/></>}
          line={`Lots ${shown.lots || '—'} · Qty ${shown.quantity || '—'} · Cost ${money(shown.premiumCost)} · NIFTY trigger ${fmt(ev.trigger)} · NIFTY stop ${fmt(ev.stop)} · Stop price is an estimate`}>
          <SectionHead title="CHECKLIST" aside={count(checks,row=>row.pass) + '/' + checks.length}/>
          <div className="fyers-ref-dots scalp">{checks.map(c=><div key={c.id} title={c.detail} className={'fyers-ref-dot ' + (c.pass ? 'pass' : 'fail')}><span>{c.label}</span><strong>{c.pass?'PASS':'WAIT'}</strong></div>)}</div>
        </SetupCard>
        {!held && !position && <FundsShortNotice status={server.status} strategy="SCALP"/>}
        <div className="fyers-ref-actions">

          <div className="fyers-ref-scalp-order-actions iom-fixed">
            <button type="button" className="fyers-ref-scalp-buy iom-btn" disabled={!ready} onClick={manual} aria-label={selectedSide ? `${buyName} Mentor-selected ${selectedSide} scalp` : `${buyName}: wait for Mentor scalp direction`}>
              <span>{selectedSide ? `${word} BUY ${selectedSide}` : `${word} BUY · WAIT`}</span>
              {ready ? <small className="buy-size"><span>{shown.lots} {shown.lots === 1 ? 'lot' : 'lots'}</span><b>{money(shown.premiumCost)}</b></small> : <small>{buying ? 'Sending…' : approval.state === 'awaiting' ? 'Awaiting' : lockedWord(check)}</small>}
            </button>
            <button className="fyers-ref-scalp-sell iom-btn" type="button" disabled={held ? held.selling || held.entry == null || server.pending.SCALP === 'sell' : !position} onClick={sell}>{sellWord} SELL</button>
          </div>
        </div>
      </div>
    </div>
  </div>;
}
export function FyersDetail({ snapshot, onBack }) {
  const rows = Array.isArray(snapshot?.parameters) ? snapshot.parameters : [];
  const mandatory = rows.filter(r=>r.mandatory), confirm = rows.filter(r=>!r.mandatory);
  const classification = classifyResearchSetup(snapshot);
  return <div className="fyers-ref-page fyers-ref-detail">
    <button type="button" className="fyers-ref-back" onClick={onBack}>‹ Back</button>
    <h1>13-point detail</h1><p>Advanced view · score {snapshot?.decision?.score ?? '—'}/100</p>
    <section className="fyers-ref-card"><SectionHead title="MANDATORY" aside={classification.mandatoryPassCount + '/5 · ' + (classification.hardSafetyPassed?'SAFETY PASS':'WAIT')}/>{mandatory.map(row=><div className={'fyers-ref-param-row ' + ParamTone(row)} key={row.id}><ParamLabel row={row}/><div className="fyers-ref-progress"><span style={{width:row.gatePassed?'100%':'12%'}}/></div><strong>{row.gatePassed?'PASS':'WAIT'}</strong></div>)}</section>
    <section className="fyers-ref-card"><SectionHead title="CONFIRMATIONS" aside={classification.confirmationPassCount+'/8'}/>{confirm.map(row=><div className={'fyers-ref-param-row ' + ParamTone(row)} key={row.id}><ParamLabel row={row}/><div className="fyers-ref-progress"><span style={{width:row.status==='green'?'100%':row.status==='amber'?'50%':'7%'}}/></div><strong>{row.status==='green'?'PASS':row.status==='amber'?'PART':'WAIT'}</strong></div>)}</section>
    <FyersMarketContext snapshot={snapshot}/>
  </div>;
}
export function FyersTicket({ snapshot, settings, liveQuote, onBack }) {
  const [copied,setCopied] = useState(false);
  const option = snapshot?.option || {}, market = snapshot?.market || {}, structure=snapshot?.structure || {};
  const sizing = calculateSimulationSizing(snapshot,settings,liveQuote);
  const price = liveQuote && liveQuote.optionSymbol === option.symbol ? positive(liveQuote.optionPrice) : positive(option.ltp);
  const values = [['Lots / Qty',(sizing.lots||'—') + ' / ' + (sizing.quantity||'—')],['Option ref.',money(option.ltp)],['Buy option price · limit',money(price)],['Initial stop price',money(option.estimatedPremiumStop)],['NIFTY stop',fmt(structure.underlyingStop)],['NIFTY target',fmt(structure.underlyingTarget)],['Premium cost',money(sizing.premiumCost)],['Amount per trade',money(settings.tradeAmount)]];
  function copy() {
    const text = ['TRADE PLAN · TEXT ONLY', 'Symbol: '+(option.symbol||'—'), 'Spot: '+fmt(market.spot), ...values.map(([label,value])=>label+': '+value)].join('\n');
    if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).then(()=>setCopied(true)).catch(()=>setCopied(false));
  }
  return <div className="fyers-ref-page fyers-ref-ticket"><button type="button" className="fyers-ref-back" onClick={onBack}>‹ Back</button><h1>Review 13-point trade</h1><p>Text only · no order sent</p>
    <section className="fyers-ref-card"><SectionHead title={'BUY · '+(option.symbol||'WAITING FOR OPTION')} aside="13-POINT · RESEARCH"/>{values.map(([label,value])=><div className="fyers-ref-ticket-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}</section>
    <button className="fyers-ref-copy" onClick={copy} disabled={!option.symbol}>{copied?'Trade details copied':'Copy trade details'}</button>
  </div>;
}
export function FyersPositions({ defaultSlot = 'core', corePosition, scalpPosition, history, snapshot, coreMentor, scalpMentor, alertsEnabled, toggleAlerts, onExit, server }) {
  const [pf,setPf] = useKeptFilters('positions', POSITIONS_DEFAULTS);
  const [sheet,setSheet] = useState(false);
  const moneyFilter = pf.kind;
  const [numbers,setNumbers] = useState(() => { try { return (['open','closed'].includes(window.localStorage.getItem('iom-pos-numbers')) ? window.localStorage.getItem('iom-pos-numbers') : 'total'); } catch { return 'total'; } });
  const withVersions = true; // All lists the practice versions too; they have their own chip as well
  const groups = boardGroups(server.status);
  const spreadLive = useSpreadStatus();
  const jLive = useJStatus();
  const jOpen = jLive.j?.open || [];
  const jReal = (server?.trades || []).filter(t => t.strategy === 'J' && t.real);
  const jPaper = (server?.trades || []).filter(t => t.strategy === 'J' && !t.real);
  const spreadOpen = spreadLive.spread?.open || [], spreadClosed = spreadLive.spread?.closedToday || [];
  const heldCore = tradeFor(server.trades, 'CORE'), heldScalp = tradeFor(server.trades, 'SCALP');
  const openCore = Number(Boolean(corePosition)) + Number(Boolean(heldCore)), openScalp = Number(Boolean(scalpPosition)) + Number(Boolean(heldScalp));
  // Open on the strategy that holds a trade, so an open trade is never hidden behind the other tab.
  // The Open tab comes first and is the default: every open trade, from every strategy, is in it.
  const [slot,setSlot] = useState('open');
  // Every trade closed today, filed under its strategy. The two tests are not positions.
  const everyRecord = dedupeHistory(history);
  const rangeNow = Date.now();
  const posRange = dateRange(pf, rangeNow);
  const rangeLabel = pf.dates==='today' ? 'today' : pf.dates==='yesterday' ? 'yesterday' : pf.dates==='week' ? 'in the last 7 days' : pf.dates==='days30' ? 'in the last 30 days' : 'in this range';
  const closedToday = (pf.dates==='today' ? todaysPositions(everyRecord, rangeNow) : everyRecord.filter(trade => { const at=Date.parse(trade.closedAt||trade.openedAt||''); return Number.isFinite(at) && posRange && istDay(at)>=posRange[0] && istDay(at)<=posRange[1]; })).filter(trade => !isSpreadRecord(trade));
  // The chips above narrow everything on this page: the open cards, today's totals and the closed list.
  const showLocal = moneyFilter === 'all' || moneyFilter === 'practice';
  const moneyOk = trade => moneyFilter === 'all' || (moneyType(trade) === 'Real money') === (moneyFilter === 'real');
  // A practice version copies the same setup as your own practice trade. All lists them too, Practice does not.
  const isVersion = trade => Boolean(trade?.paperVariant);
  const closedMine = closedToday.filter(trade => !isVersion(trade)), closedVersions = closedToday.filter(isVersion);
  const openBy = { all: groups.real.length+groups.paper.filter(t=>withVersions||!t.variant).length, practice: groups.paper.filter(t=>!t.variant).length, real: groups.real.length, versions: groups.paper.filter(t=>t.variant).length };
  const closedBy = { all: closedToday.length, practice: closedMine.filter(t=>moneyType(t)!=='Real money').length, real: closedMine.filter(t=>moneyType(t)==='Real money').length, versions: closedVersions.length };
  // The two strategy tabs count only what the chip above lets through, so every number agrees.
  const chipTrades = [...(moneyFilter==='all'||moneyFilter==='real'?groups.real:[]), ...groups.paper.filter(t=>moneyFilter==='all'?(withVersions||!t.variant):moneyFilter==='practice'?!t.variant:moneyFilter==='versions'?Boolean(t.variant):false)];
  const closedFor = strategy => (moneyFilter==='versions' ? closedVersions : moneyFilter==='all' ? closedToday : closedMine).filter(t=>moneyOk(t) && !isJRecord(t) && isScalpRecord(t)===(strategy==='SCALP')).length;
  const shownBy = strategy => { const open = chipTrades.filter(t=>t.strategy===strategy).length; const closed = closedFor(strategy); return numbers==='open' ? open : numbers==='closed' ? closed : sum(open, closed); };
  const jClosedCount = closedToday.filter(t=>moneyOk(t) && isJRecord(t)).length;
  const jOpenCount = (showLocal ? jOpen.length + jPaper.length : 0) + (moneyFilter==='all'||moneyFilter==='real' ? jReal.length : 0);
  const jShown = (numbers==='open' ? jOpenCount : numbers==='closed' ? jClosedCount : jOpenCount + jClosedCount);
  const sum = (a,b) => (typeof b === 'number' ? a + b : a);
  const shownNumber = key => numbers==='open' ? openBy[key] : numbers==='closed' ? closedBy[key] : sum(openBy[key], closedBy[key]);
  const chipOptions = [['all','All'],['practice','Practice'],['real','Real'],['versions','Versions']].map(([key,label])=>[key,label,shownNumber(key)]);
  const slotRows = (moneyFilter==='versions' ? closedVersions : moneyFilter==='all' ? closedToday : closedMine).filter(trade => (slot === 'j' ? isJRecord(trade) : !isJRecord(trade) && isScalpRecord(trade) === (slot === 'scalp')) && moneyOk(trade));
  const inSlot = pf.status==='open' ? [] : sortTrades(applyFilters(filterJournal(slotRows,{strategy:'all',source:pf.source,tag:pf.tag}),{...pf,strategy:'all',dates:'all'}),pf.sort==='most'?'newest':pf.sort);
  const posCounts = { all: shownNumber('all'), practice: shownNumber('practice'), real: shownNumber('real'), versions: shownNumber('versions') };
  const slotName = slot === 'spread' ? 'Spread' : slot === 'core' ? '13-point' : slot === 'j' ? 'J Strategy' : 'Scalp';
  // The summary card counts exactly what the filters let through, across both strategy tabs: the chip, dates,
  // source, result and status, for Real, Server practice and the Practice versions alike.
  const summary = positionsSummary(closedToday, pf, spreadClosed);
  // Open J trades live in their own list. They are shown on the board like every other open trade, and counted in the day's table.
  const jBoard = (showLocal && pf.status !== 'closed' ? jOpen : []).map(t => ({ trade: { id: t.id, strategy: 'J', symbol: t.symbol, quantity: t.quantity, entry: t.entry, lastPrice: t.now?.bid ?? null, stop: t.stop, real: false, variant: false }, sell: () => jLive.sell(t) }));
  const openForDay = pf.dates === 'today' && pf.status !== 'closed' ? [
    ...(chipTrades.filter(t => t.strategy !== 'J').map(t => ({ strategy: t.strategy, pnl: gainOf(t) }))),
    ...jOpen.filter(() => showLocal).map(t => ({ strategy: 'J', pnl: t.pnl })),
    ...(showLocal ? spreadOpen.map(t => ({ strategy: 'SPREAD', pnl: t.pnl?.combined ?? null })) : [])] : [];
  const day = dayBreakdown({ closed: positionsClosedRows(closedToday, pf), spreadClosed: positionsSpreadRows(pf, spreadClosed), open: openForDay });
  const openHere = slot==='core' ? openCore : slot==='scalp' ? openScalp : slot==='j' ? jOpenCount : slot==='spread' ? (showLocal ? spreadOpen.length : 0) : 0;
  const openTabCount = chipTrades.length + jOpenCount + (showLocal ? spreadOpen.length + Number(Boolean(corePosition)) + Number(Boolean(scalpPosition)) : 0);
  const anyOpen = Boolean(chipTrades.length + openCore + openScalp + jOpenCount + (showLocal ? spreadOpen.length : 0));
  const summaryScope = { all:'Real, Server practice and Practice versions', practice:'Practice only', real:'Real money only', versions:'Practice versions only' }[moneyFilter];
  return <div className="fyers-ref-page fyers-ref-positions"><h1>Positions</h1>
    <div className="pg-tools" style={{justifyContent:'flex-end'}}>
      <ExportCsv trades={slot==='spread'?[]:inSlot} page="positions" nameBits={[moneyFilter, slotName]}/>
      <FilterButton value={pf} defaults={POSITIONS_DEFAULTS} onOpen={()=>setSheet(true)}/>
      <PageGear title="Positions settings">
        <GearRow title="Exit alerts" note="Tells you when a trade should be sold."><GearSwitch label="Exit alerts" on={Boolean(alertsEnabled)} onChange={()=>toggleAlerts?.()}/></GearRow>
        <GearRow title="Numbers on the chips" note="Total trades today (open + closed), only open now, or only closed today."><span className="pg-seg" role="group" aria-label="Numbers on the chips">{[['total','Total'],['open','Open'],['closed','Closed']].map(([v,t])=><button type="button" key={v} className={numbers===v?'active':''} aria-pressed={numbers===v} onClick={()=>{ setNumbers(v); try { window.localStorage.setItem('iom-pos-numbers',v); } catch {} }}>{t}</button>)}</span></GearRow>
      </PageGear></div>
    <ActiveChips value={pf} defaults={POSITIONS_DEFAULTS} onChange={setPf}/>
    <FiltersPage open={sheet} onClose={()=>setSheet(false)} value={pf} defaults={POSITIONS_DEFAULTS} onChange={setPf} page="positions" counts={posCounts} resultCount={inSlot.length}/>
    <div className="fyers-ref-segment fyers-ref-segment-five" role="tablist" aria-label="Positions">{[['open','Open',openTabCount],...DAY_ROWS.map(([k,label])=>[k,label,day.rows[k].closed+day.rows[k].open])].map(([key,label,count])=><button type="button" role="tab" aria-selected={slot===key} key={key} className={slot===key?'active':''} onClick={()=>setSlot(key)}><span>{label}{count>0&&<b className="seg-badge" aria-label={key==='open'?`${count} open`:`${count} today`}>{count>999?'999+':count}</b>}</span></button>)}</div>
    {slot==='open' && <section className="fyers-ref-open" aria-label="Open positions">
      <PositionsDayCard day={day} slot="open" mode="open"/>
      {pf.status==='closed' ? <p className="main-practice-note">The filter is set to closed trades only, so open trades are hidden.</p> : <>
        <PositionsBoard server={server} filter={moneyFilter} showVersions={withVersions} extra={jBoard} quietEmpty/>
        {(moneyFilter==='all'||moneyFilter==='real') && jReal.map(trade=><ServerTradeCard key={trade.id} trade={trade} server={server}/>)}
        {showLocal && jPaper.map(trade=><ServerTradeCard key={trade.id} trade={trade} server={server}/>)}
        {showLocal && spreadOpen.map(trade=><SpreadCard key={trade.id} trade={trade} onSell={spreadLive.sell} selling={Boolean(spreadLive.busy[trade.id])}/>)}
        {showLocal && <div className="fyers-ref-position-active">
          {server.messages.CORE && <p className="main-practice-note" role="status">{server.messages.CORE.message}</p>}
          {server.messages.SCALP && <p className="main-practice-note" role="status">{server.messages.SCALP.message}</p>}
          {!server.status && <p className="main-practice-note" role="status">Your server trades cannot be shown right now. {server.problem}</p>}
          {corePosition && <><PositionAlertBanner position={corePosition} mentor={coreMentor} alertsEnabled={alertsEnabled} onExit={meta=>onExit('core',{...meta,closedBy:'USER'})}/><LivePositionPanel position={corePosition} onExit={meta=>onExit('core',meta)} history={history} snapshot={snapshot}/></>}
          {scalpPosition && <><PositionAlertBanner position={scalpPosition} mentor={scalpMentor} alertsEnabled={alertsEnabled} onExit={meta=>onExit('scalp',{...meta,closedBy:'USER'})}/><LivePositionPanel position={scalpPosition} onExit={meta=>onExit('scalp',meta)} history={history} snapshot={snapshot}/></>}
        </div>}
        {spreadLive.problem && !spreadLive.spread && showLocal && <p className="main-practice-note" role="status">Spread trades cannot be shown right now. {spreadLive.problem}</p>}
        {jLive.problem && !jLive.j && showLocal && <p className="main-practice-note" role="status">J trades cannot be shown right now. {jLive.problem}</p>}
        {(jLive.note || spreadLive.note) && <p className="main-practice-note" role="status">{jLive.note || spreadLive.note}</p>}
        {!anyOpen && <p className="main-practice-note pb-empty">No open trades{moneyFilter === 'all' ? '' : ' in this list'}.</p>}
      </>}
    </section>}
    {slot!=='open' && <>
      {openHere>0 && <p className="main-practice-note fyers-ref-openhere">{openHere} open {slotName} trade{openHere===1?'':'s'}. <button type="button" className="fyers-ref-linkbtn" onClick={()=>setSlot('open')}>See it in the Open tab ›</button></p>}
      <PositionsDayCard day={day} slot={slot} scope={pf.dates==='today'?'closed today':rangeLabel}/>
      {slot==='spread' && <section className="fyers-ref-spread" aria-label="Spread positions">
        {!showLocal ? <p className="main-practice-note">Spread is practice only, so it is not in this list.</p> : <>
          <section className="fyers-ref-journal fyers-ref-today-trades"><h2>Closed · {spreadClosed.length}</h2>
          <SpreadClosedRows trades={spreadClosed}/></section>
          {spreadLive.spread && !spreadClosed.length && <p className="main-practice-note">No Spread trade has closed today.</p>}
        </>}
      </section>}
      <section className="fyers-ref-journal fyers-ref-today-trades" hidden={slot==='spread' || pf.status==='open'} aria-label={`${slotName} trades closed ${rangeLabel}`}>
        <h2>Closed{pf.dates==='today'?'':' · '+rangeLabel} · {inSlot.length}</h2>
        {inSlot.length ? <div className="history-panel history-panel-v2">{slot==='scalp' && <VersionSummary trades={inSlot}/>}<TradeRows trades={inSlot} everything={everyRecord}/></div>
          : <p className="main-practice-note">{moneyFilter==='versions'?`No practice-version trade has closed ${rangeLabel}.`:`No ${moneyFilter==='real'?'Real money ':''}${slotName} trade has closed ${rangeLabel}.`}</p>}
      </section>
    </>}
  </div>;
}
// The Journal and Trade Archive are the same screen showing different dates.
export function FyersJournal({ history: savedHistory, onNavigate, archive = false }) {
  const [f,setF]=useKeptFilters(archive?'archive':'journal', DEFAULT_FILTERS);
  // The phone keeps the latest 1,000 trades. "Load all" reads every older one from the journal, for this view only.
  const [older,setOlder]=useState({ trades:[], total:null, state:'idle', done:0 });
  useEffect(()=>{ let live=true; loadRemotePage(1,0).then(r=>{ if(live&&r.total!=null) setOlder(o=>({...o,total:r.total})); }).catch(()=>{}); return ()=>{ live=false; }; },[]);
  const loadAll=()=>{ setOlder(o=>({...o,state:'loading',done:0})); loadAllRemoteTrades((done,total)=>setOlder(o=>({...o,done,total:total??o.total}))).then(r=>setOlder({ trades:r.trades, total:r.total, state:r.trades.length?'done':'none', done:r.trades.length })).catch(()=>setOlder(o=>({...o,state:'failed'}))); };
  const history=older.trades.length?[...savedHistory,...older.trades]:savedHistory;
  const [sheet,setSheet]=useState(false);
  const {source,strategy,tag}=f;
  const desktop=useDesktop();
  // Remove repeated copies first, then filter, so the filtered counts add up to "All".
  // "Not counted" test trades are hidden from the list only; their saved records stay.
  const everyRow=countedTrades(dedupeHistory(journalPeriod(history,archive))).filter(row=>!archive||(!isSpreadRecord(row)&&!isJRecord(row)));
  // A practice version copies the same setup as your own practice trade. All shows them too, with their own
  // totals strip so they are never added into Real or Server practice. Practice keeps only your own trades.
  const isVersion=r=>Boolean(r?.paperVariant);
  const mineRows=everyRow.filter(r=>!isVersion(r)), versionRows=everyRow.filter(isVersion);
  const money=archive?'all':f.kind;
  const rows=money==='versions'?versionRows:money==='all'?everyRow:mineRows;
  const moneyRows=money==='all'||money==='versions'?rows:rows.filter(r=>(moneyType(r)==='Real money')===(money==='real'));
  // Strategy, source and tag use the existing rules; dates, result, version, check and sort come from the Filters page.
  const base=filterJournal(moneyRows,{strategy,source,tag});
  const filtered=sortTrades(applyFilters(base,{...f,strategy:'all'}),f.sort==='most'?'newest':f.sort);
  const boardRows=applyFilters(base,{...f,strategy:'all',version:'all',check:'any'});
  const range=dateRange(f);
  const rangeText=range?(range[0]===range[1]?range[0]:`${range[0]} to ${range[1]}`):'all dates';
  const pickBoard=(by,key)=>setF(v=>by==='version'?{...v,version:v.version===key?'all':key}:by==='filter'?{...v,check:v.check===key?'any':key}:{...v,strategy:v.strategy===({'13-point':'core',Scalp:'scalp',Spread:'spread','J Strategy':'j'}[key]||key)?'all':({'13-point':'core',Scalp:'scalp',Spread:'spread','J Strategy':'j'}[key]||key)});
  const summaryRows=applyFilters(filterJournal(everyRow,{strategy:'all',source,tag}),{...f,strategy:'all',version:'all',check:'any'});
  const counts={all:everyRow.length,practice:mineRows.filter(r=>moneyType(r)!=='Real money').length,real:mineRows.filter(r=>moneyType(r)==='Real money').length,versions:versionRows.length};

  return <div className={`fyers-ref-page fyers-ref-journal${desktop?' dv-page':''}`}><div className="fyers-ref-journal-title"><h1>{archive?'Trade Archive':'Trade journal'}</h1><p>{archive?'Trades before 30 Nov 2026':'Trades from 30 Nov 2026'}</p></div>
    <div className="pg-tools" style={{justifyContent:'flex-end'}}>
      {!desktop && <ExportCsv trades={filtered} page={archive?'trade-archive':'trade-journal'} nameBits={[money, strategy==='all'?'':strategy]}/>}
      <FilterButton value={f} onOpen={()=>setSheet(true)}/></div>
    <ActiveChips value={f} onChange={setF} archive={archive}/>
    <FiltersPage open={sheet} onClose={()=>setSheet(false)} value={f} onChange={setF} page="journal" archive={archive} counts={counts} resultCount={filtered.length}/>
    {(savedHistory.length>=1000 || (older.total!=null && older.total>savedHistory.length) || older.state!=='idle') && <section className="jload" aria-live="polite">
      {older.state==='loading' ? <p>Loading every trade… <b>{older.done.toLocaleString('en-IN')}</b>{older.total?` of ${older.total.toLocaleString('en-IN')}`:''}</p>
        : older.state==='done' ? <p>Showing <b>all {everyRow.length.toLocaleString('en-IN')}</b> trades. Older ones are read from the journal each time and are not kept on this phone.</p>
        : older.state==='failed' ? <p>The journal did not answer. <button type="button" onClick={loadAll}>Try again</button></p>
        : older.state==='none' ? <p>The journal sent no older trades.</p>
        : <p>Showing the latest <b>{savedHistory.length.toLocaleString('en-IN')}</b>{older.total?` of ${older.total.toLocaleString('en-IN')}`:''} trades. <button type="button" onClick={loadAll}>Load all trades</button></p>}
    </section>}
    <JournalSummary trades={summaryRows} tab={f.kind==='real'?'real':f.strategy} selected={f.version!=='all'?f.version:''}
      onTab={key=>setF(v=>key==='real'?{...v,kind:'real',strategy:'all',version:'all',check:'any'}:{...v,kind:v.kind==='real'?'all':v.kind,strategy:key,version:'all',check:'any'})}
      onVersion={key=>{ if(/^(other|own|real):/.test(key)) return; setF(v=>({...v,version:v.version===key?'all':key})); }}/>
    {!archive && money==='versions' && <VersionBoard trades={boardRows} sort={f.sort} minTrades={f.small?7:0} rangeText={rangeText} selected={f.check!=='any'?f.check:f.version!=='all'?f.version:''} onPick={pickBoard}/>}
    {desktop ? <DesktopJournal rows={sortTrades(applyFilters(filterJournal(money==='all'?everyRow:money==='versions'?versionRows:moneyRows,{strategy,source,tag}),{...f,strategy:'all'}),f.sort==='most'?'newest':f.sort)} archive={archive}/> : <>
    <div className="fyers-ref-journal-layout"><History showSpread={!archive} order={f.sort==='newest'||f.sort==='most'?'':f.sort} history={filtered} allRecords={everyRow} emptyText={rows.length?'No trades match these filters.':archive?'No archived trades have loaded yet.':'No completed trades from 30 Nov yet. Older trades are in Trade Archive, in the ☰ menu.'}/><JournalInsights trades={filtered} onNavigate={page=>onNavigate(archive&&page==='analysis'?'archive-analysis':page)}/></div>
    </>}
  </div>;
}
export function FyersSettings({ settings, onSave }) {
  const desktop=useDesktop();
  return <SettingsScreen desktop={desktop} settings={settings} onSave={onSave}/>;
}
