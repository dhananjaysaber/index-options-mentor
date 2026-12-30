// Zoomable candlestick drawing (TradingView Lightweight Charts, Apache-2.0).
// It only draws the candles and price lines it is given. No strategy reads from it.
import { useEffect, useRef } from 'react';
import { CandlestickSeries, createChart, LineStyle } from 'lightweight-charts';

// The library labels time as UTC, so shift by +5:30 to label it in India time.
const IST_OFFSET_SECONDS = 19800;
const LEVEL_STYLE = {
  vwap: { color: '#F2B84B', lineStyle: LineStyle.Dashed },
  orh: { color: '#8A94A6', lineStyle: LineStyle.Dotted },
  orl: { color: '#8A94A6', lineStyle: LineStyle.Dotted },
  entry: { color: '#4C7DFF', lineStyle: LineStyle.Solid },
  stop: { color: '#F0616D', lineStyle: LineStyle.Dashed },
  target: { color: '#2ECC8F', lineStyle: LineStyle.Dashed },
  pivot: { color: '#D9B779', lineStyle: LineStyle.Solid },
  res: { color: '#F0616D', lineStyle: LineStyle.Dashed },
  sup: { color: '#2ECC8F', lineStyle: LineStyle.Dashed }
};

// Chart looks. "classic" is the one in use. The others are drawing options only; no price or level changes.
const LOOKS = {
  classic: { up: '#2ECC8F', down: '#F0616D', grid: 'rgba(138,148,166,.12)', vert: true, border: false, width: 1, tag: 26, label: '' },
  royal: { up: '#2ECC8F', down: '#F0616D', grid: 'rgba(217,183,121,.07)', vert: false, border: true, width: 2, tag: 38, label: 'light' }
};
function chartLook() {
  try { const name = new URLSearchParams(window.location.search).get('chart') || window.localStorage.getItem('iom-chart-look'); return LOOKS[name] ? name : 'royal'; } catch { return 'royal'; }
}

// Two fingers zoom sideways (time), up and down (NIFTY levels), or both when
// held diagonally. The library's own pinch can only zoom sideways. One finger
// moves the chart in every direction.
const AXIS_GAP = 40;
function touchControls(element, chart) {
  let pinch = null, drag = null;
  const gaps = ([a, b]) => ({ x: Math.abs(a.clientX - b.clientX), y: Math.abs(a.clientY - b.clientY) });
  const factor = (from, to) => Math.min(8, Math.max(1 / 8, from / Math.max(20, to)));
  const block = event => { event.preventDefault(); event.stopPropagation(); };
  const start = event => {
    const scale = chart.priceScale('right');
    if (event.touches.length === 1 && !pinch) {
      // The library moves the price levels with the finger only when they are not automatic.
      const auto = scale.options().autoScale;
      drag = { y: event.touches[0].clientY, auto, upDown: false };
      scale.setAutoScale(false);
      return;
    }
    if (event.touches.length !== 2) return;
    block(event);
    drag = null;
    const time = chart.timeScale(), times = time.getVisibleLogicalRange(), prices = scale.getVisibleRange();
    if (!times || !prices) return;
    const [a, b] = event.touches, gap = gaps(event.touches);
    const left = element.getBoundingClientRect().left;
    const share = Math.min(1, Math.max(0, ((a.clientX + b.clientX) / 2 - left) / Math.max(1, time.width())));
    pinch = { scale, time, gap, share, width: times.to - times.from, anchor: times.from + share * (times.to - times.from),
      middle: (prices.from + prices.to) / 2, half: (prices.to - prices.from) / 2 };
  };
  const move = event => {
    if (drag && Math.abs((event.touches[0]?.clientY ?? drag.y) - drag.y) > 8) drag.upDown = true;
    if (!pinch) return;
    // Until every finger lifts, the library and the page must not also move.
    block(event);
    if (event.touches.length !== 2) return;
    const gap = gaps(event.touches);
    if (pinch.gap.x >= AXIS_GAP) {
      const width = Math.min(2000, Math.max(10, pinch.width * factor(pinch.gap.x, gap.x)));
      const from = pinch.anchor - pinch.share * width;
      pinch.time.setVisibleLogicalRange({ from, to: from + width });
      element.dataset.timeSpan = String(width);
    }
    if (pinch.gap.y >= AXIS_GAP) {
      const half = pinch.half * factor(pinch.gap.y, gap.y);
      pinch.scale.setVisibleRange({ from: pinch.middle - half, to: pinch.middle + half });
      element.dataset.priceSpan = String(half * 2);
    }
  };
  const end = event => {
    if (event.touches.length) return;
    // A tap or a sideways swipe leaves automatic price levels as they were.
    if (drag && !drag.upDown && drag.auto) chart.priceScale('right').setAutoScale(true);
    drag = null;
    pinch = null;
  };
  const options = { capture: true, passive: false };
  element.addEventListener('touchstart', start, options);
  element.addEventListener('touchmove', move, options);
  element.addEventListener('touchend', end, true);
  element.addEventListener('touchcancel', end, true);
  element.style.touchAction = 'none';
  return () => {
    element.removeEventListener('touchstart', start, options);
    element.removeEventListener('touchmove', move, options);
    element.removeEventListener('touchend', end, true);
    element.removeEventListener('touchcancel', end, true);
  };
}

// On phones the column is slim, and is left out only while there are no lines.
// Line names sit in their own column left of the chart, so they cover neither the
// candles nor the NIFTY numbers. Names for close lines are spaced apart, and a
// short connector joins each one to its line.
const TAG_HEIGHT = 26;
const TAG_STEP = TAG_HEIGHT + 3;
export function spaceTags(lines, height, size = TAG_HEIGHT) {
  const step = size + 3;
  const tags = [...lines].sort((a, b) => a.y - b.y).map(line => ({ ...line, top: line.y - size / 2 }));
  tags.forEach((tag, i) => { tag.top = Math.max(tag.top, i ? tags[i - 1].top + step : 0); });
  for (let i = tags.length - 1; i >= 0; i -= 1) {
    tags[i].top = Math.min(tags[i].top, i === tags.length - 1 ? height - size : tags[i + 1].top - step);
  }
  return tags;
}

function drawTags(column, chart, series, levels, paneHeight) {
  // A line that has been moved out of view has no name until it is back.
  const visible = levels.map(level => ({ ...level, y: series.priceToCoordinate(level.value) }))
    .filter(level => level.y != null && level.y >= 0 && level.y <= paneHeight);
  const size = LOOKS[chartLook()].tag;
  const tags = spaceTags(visible, paneHeight, size);
  const signature = tags.map(tag => `${tag.name}:${tag.value}:${Math.round(tag.y)}:${Math.round(tag.top)}`).join('|');
  if (column.dataset.signature === signature) return;
  column.dataset.signature = signature;
  const edge = column.clientWidth;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const boxes = tags.map(tag => {
    const color = LEVEL_STYLE[tag.key].color;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M${edge - 8} ${tag.top + size / 2} L${edge} ${tag.y}`);
    path.setAttribute('stroke', color);
    path.setAttribute('fill', 'none');
    svg.append(path);
    const box = document.createElement('div');
    box.className = 'nifty-chart-tag';
    box.style.top = `${tag.top}px`;
    if (size !== TAG_HEIGHT) box.style.height = `${size}px`;
    box.style.setProperty('--tag', color);
    box.style.borderLeftColor = color;
    const name = document.createElement('span');
    // The slim phone column shows the short form of the one long name.
    name.textContent = tag.name;
    if (tag.name === 'INVALIDATION') name.dataset.short = 'INVALID';
    name.style.color = color;
    const value = document.createElement('strong');
    value.textContent = String(Math.round(tag.value * 100) / 100);
    box.append(name, value);
    return box;
  });
  column.replaceChildren(svg, ...boxes);
}

// The chart redraws on every zoom, drag and price change; the names follow it.
function followRedraws(redrawn) {
  const views = [{ renderer: () => ({ draw: redrawn }) }];
  return { paneViews: () => views };
}

export default function CandleCanvas({ candles, levels, viewKey, visibleCandles, onHover, label, keepAll = false }) {
  const holder = useRef(null);
  const column = useRef(null);
  const api = useRef(null);
  const fitted = useRef('');
  const hover = useRef(onHover);
  hover.current = onHover;
  const named = useRef([]);
  named.current = levels;
  const keep = useRef([]);
  // Strategy charts keep only entry, stop and target in view. The pivot chart keeps every support and resistance line in view.
  keep.current = levels.filter(level => keepAll || ['entry', 'stop', 'target'].includes(level.key)).map(level => level.value);

  useEffect(() => {
    const element = holder.current;
    const look = LOOKS[chartLook()];
    const chart = createChart(element, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: getComputedStyle(element).color, fontSize: 11, attributionLogo: true },
      grid: { vertLines: { color: look.grid, visible: look.vert }, horzLines: { color: look.grid } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, rightOffset: 5, minBarSpacing: 1 },
      localization: { locale: 'en-IN' },
      // One finger moves the chart; swipe outside the chart to scroll the page. Pinch is handled below.
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: true, pinch: false, axisPressedMouseMove: true }
    });
    const series = chart.addSeries(CandlestickSeries, {
      // Keep the entry, stop and target lines on screen along with the candles.
      autoscaleInfoProvider: original => {
        const info = original();
        if (!info?.priceRange) return info;
        const prices = keep.current;
        return { ...info, priceRange: { minValue: Math.min(info.priceRange.minValue, ...prices), maxValue: Math.max(info.priceRange.maxValue, ...prices) } };
      },
      upColor: look.hollowUp ? 'rgba(46,204,143,.08)' : look.up, downColor: look.down, wickUpColor: look.up, wickDownColor: look.down,
      borderVisible: look.border, borderUpColor: look.up, borderDownColor: look.down
    });
    let frame = 0;
    series.attachPrimitive(followRedraws(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (column.current) drawTags(column.current, chart, series, named.current, element.clientHeight - chart.timeScale().height());
      });
    }));
    chart.subscribeCrosshairMove(event => {
      const bar = event.time ? event.seriesData.get(series) : null;
      hover.current?.(bar || null);
    });
    api.current = { chart, series, lines: [] };
    const stopPinch = touchControls(element, chart);
    return () => {
      stopPinch();
      cancelAnimationFrame(frame);
      api.current = null;
      fitted.current = '';
      chart.remove();
    };
  }, []);

  useEffect(() => {
    const current = api.current;
    if (!current) return;
    const byTime = new Map(candles.map(row => [row.time + IST_OFFSET_SECONDS, row]));
    current.series.setData([...byTime.entries()].sort((a, b) => a[0] - b[0])
      .map(([time, row]) => ({ time, open: row.open, high: row.high, low: row.low, close: row.close })));
    // Set the starting zoom once per day and timeframe; refreshes keep the user's own zoom.
    if (fitted.current !== viewKey && byTime.size) {
      fitted.current = viewKey;
      showLatest();
    }
  }, [candles, viewKey]);

  const levelKey = levels.map(level => `${level.key}:${level.name}:${level.value}`).join('|');
  useEffect(() => {
    const current = api.current;
    if (!current) return;
    current.lines.forEach(line => current.series.removePriceLine(line));
    current.lines = levels.map(level => current.series.createPriceLine({
      price: level.value, title: '', lineWidth: level.key === 'vwap' ? LOOKS[chartLook()].width : 1, axisLabelVisible: false, ...LEVEL_STYLE[level.key]
    }));
  }, [levelKey]);

  function showLatest() {
    const total = api.current?.series.data().length || 0;
    if (!total) return;
    api.current.chart.priceScale('right').applyOptions({ autoScale: true });
    api.current.chart.timeScale().setVisibleLogicalRange({ from: total - visibleCandles, to: total + 4 });
  }

  function zoom(factor) {
    const scale = api.current?.chart.timeScale();
    const range = scale?.getVisibleLogicalRange();
    if (!range) return;
    const width = Math.max(10, (range.to - range.from) * factor);
    scale.setVisibleLogicalRange({ from: range.to - width, to: range.to });
  }

  return (
    <div className="nifty-chart-canvas-wrap" data-chart-look={chartLook()} data-chart-label={LOOKS[chartLook()].label || undefined}>
      <div className={`nifty-chart-plot${levels.length ? ' has-lines' : ''}`}>
        <div className="nifty-chart-tags" ref={column} aria-hidden="true" />
        <div className="nifty-chart-canvas" ref={holder} role="img" aria-label={label}
          data-candle-count={candles.length} data-levels={levels.map(level => level.name).join(',')} />
      </div>
      <div className="nifty-chart-zoom" role="group" aria-label="Chart zoom">
        <button type="button" aria-label="Zoom out" onClick={() => zoom(1.4)}>−</button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1 / 1.4)}>+</button>
        <button type="button" onClick={showLatest}>Latest</button>
      </div>
    </div>
  );
}
