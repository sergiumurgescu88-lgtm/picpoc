const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🧠 10 VARIANTE SMART: UTBot Stack + Filtre Profesionale...\n');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
    volume: parseFloat(p[5]) || 0,
    ema21: parseFloat(p[13]) || 0, ema200: parseFloat(p[14]) || 0,
    rsi: parseFloat(p[15]) || 50, atr: parseFloat(p[16]) || 3.0
  });
}

// Helper: ATR
function getATR(startIdx, endIdx) {
  let trSum = 0;
  for (let j = startIdx; j <= endIdx; j++) {
    const h = data[j].high, l = data[j].low, pc = j > 0 ? data[j-1].close : data[j].close;
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return trSum / (endIdx - startIdx + 1);
}

// Helper: SuperTrend
function calcSuperTrend(data, period = 10, mult = 3) {
  const st = []; let trend = 1, upper = 0, lower = 0;
  for (let i = 0; i < data.length; i++) {
    if (i < period) { st.push({ trend: 1, line: 0 }); continue; }
    const atr = getATR(i - period + 1, i);
    const hl2 = (data[i].high + data[i].low) / 2;
    let bUpper = hl2 + (mult * atr), bLower = hl2 - (mult * atr);
    upper = (bUpper < upper || data[i-1].close > upper) ? bUpper : upper;
    lower = (bLower > lower || data[i-1].close < lower) ? bLower : lower;
    trend = (st[i-1].trend === 1) ? (data[i].close < lower ? -1 : 1) : (data[i].close > upper ? 1 : -1);
    st.push({ trend, line: trend === 1 ? lower : upper });
  }
  return st;
}
const superTrend = calcSuperTrend(data, 10, 3);

const variants = [
  { id: 1, name: '1. + SuperTrend Filter', filters: ['supertrend'] },
  { id: 2, name: '2. + EMA 200 Filter', filters: ['ema200'] },
  { id: 3, name: '3. + RSI Filter', filters: ['rsi'] },
  { id: 4, name: '4. + Session Filter (London/NY)', filters: ['session'] },
  { id: 5, name: '5. + Break-Even at +1.5 ATR', filters: ['breakeven'] },
  { id: 6, name: '6. + Partial TP (50% at 1:2)', filters: ['partialtp'] },
  { id: 7, name: '7. + Volatility Filter (ATR 3-8)', filters: ['volatility'] },
  { id: 8, name: '8. + Time Exit (8h)', filters: ['timeexit'] },
  { id: 9, name: '9. + Trend Strength (EMA21>50)', filters: ['trendstrength'] },
  { id: 10, name: '10. COMBO (ST+Session+BE)', filters: ['supertrend', 'session', 'breakeven'] }
];

const results = [];

for (const v of variants) {
  let trades = [], active = null;
  let utLine = data[0].close, utTrend = 1;
  let partialTaken = false, breakEvenSet = false;

  for (let i = 22; i < data.length - 1; i++) {
    const c = data[i];
    const date = new Date(c.time);
    const hour = date.getUTCHours();

    // UTBot Logic (Key=3, ATR period=10)
    const atr10 = getATR(Math.max(0, i - 9), i);
    const nLoss = 3 * atr10;
    let newLine = utTrend === 1 ? c.close - nLoss : c.close + nLoss;
    if (utTrend === 1) {
      utLine = newLine > utLine ? newLine : utLine;
      if (c.close < utLine) { utTrend = -1; utLine = c.close + nLoss; }
    } else {
      utLine = newLine < utLine ? newLine : utLine;
      if (c.close > utLine) { utTrend = 1; utLine = c.close - nLoss; }
    }

    // Chandelier Logic (Length 22, Mult=2)
    let hh = -Infinity, ll = Infinity, trSum = 0;
    for (let j = i - 21; j <= i; j++) {
      if (data[j].high > hh) hh = data[j].high;
      if (data[j].low < ll) ll = data[j].low;
      const pc = j > 0 ? data[j-1].close : data[j].close;
      trSum += Math.max(data[j].high - data[j].low, Math.abs(data[j].high - pc), Math.abs(data[j].low - pc));
    }
    const atr22 = trSum / 22;
    const chanLong = hh - (2 * atr22);
    const chanShort = ll + (2 * atr22);

    // Entry Signal (UTBot Flip)
    const buySignal = (utTrend === 1 && data[i-1].close <= utLine && c.close > utLine);
    const sellSignal = (utTrend === -1 && data[i-1].close >= utLine && c.close < utLine);

    // Apply Filters for Entry
    let canEnter = true;
    if (v.filters.includes('supertrend')) {
      if (buySignal && superTrend[i].trend !== 1) canEnter = false;
      if (sellSignal && superTrend[i].trend !== -1) canEnter = false;
    }
    if (v.filters.includes('ema200')) {
      if (buySignal && c.close < c.ema200) canEnter = false;
      if (sellSignal && c.close > c.ema200) canEnter = false;
    }
    if (v.filters.includes('rsi')) {
      if (buySignal && c.rsi > 70) canEnter = false;
      if (sellSignal && c.rsi < 30) canEnter = false;
    }
    if (v.filters.includes('session')) {
      const inSession = (hour >= 7 && hour < 12) || (hour >= 13 && hour < 18);
      if (!inSession) canEnter = false;
    }
    if (v.filters.includes('volatility')) {
      if (c.atr < 3 || c.atr > 8) canEnter = false;
    }
    if (v.filters.includes('trendstrength')) {
      if (buySignal && !(c.ema21 > data[i].ema21)) canEnter = false;
      if (sellSignal && !(c.ema21 < data[i].ema21)) canEnter = false;
    }

    if (!active && canEnter) {
      if (buySignal) {
        active = { type: 'BUY', entry: c.close, time: c.time, idx: i, sl: chanLong, partialTaken: false, breakEvenSet: false };
      } else if (sellSignal) {
        active = { type: 'SELL', entry: c.close, time: c.time, idx: i, sl: chanShort, partialTaken: false, breakEvenSet: false };
      }
    }

    // Exit Logic
    if (active) {
      let exitPrice = c.close, reason = 'EOF';
      
      // Chandelier Exit
      if (active.type === 'BUY' && c.close < chanLong) { exitPrice = chanLong; reason = 'CHANDELIER'; }
      else if (active.type === 'SELL' && c.close > chanShort) { exitPrice = chanShort; reason = 'CHANDELIER'; }
      
      // Break-Even Filter
      if (v.filters.includes('breakeven') && !active.breakEvenSet) {
        const profit = active.type === 'BUY' ? (c.close - active.entry) : (active.entry - c.close);
        if (profit >= 1.5 * c.atr) {
          active.sl = active.entry; // Move SL to break-even
          active.breakEvenSet = true;
        }
      }
      
      // Time Exit Filter
      if (v.filters.includes('timeexit') && i - active.idx >= 96) { // 8 hours = 96 * 5min
        exitPrice = c.close; reason = 'TIME_EXIT';
      }

      // Partial TP Filter
      if (v.filters.includes('partialtp') && !active.partialTaken) {
        const profit = active.type === 'BUY' ? (c.close - active.entry) : (active.entry - c.close);
        if (profit >= 2 * c.atr) { // 1:2 RR
          trades.push({ ...active, exit: c.close, pnl: profit * 0.5, reason: 'PARTIAL_TP', time: active.time });
          active.partialTaken = true;
          active.entry = c.close; // Reset entry for remaining position
        }
      }

      if (reason !== 'EOF' || i === data.length - 2) {
        const pnl = active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice);
        trades.push({ ...active, exit: exitPrice, pnl: active.partialTaken ? pnl * 0.5 : pnl, reason });
        active = null;
      }
    }
  }

  // Calculează statistici
  const wins = trades.filter(t => t.pnl > 0).length;
  const losses = trades.filter(t => t.pnl <= 0).length;
  const total = trades.length;
  const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
  const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);
  const avgWin = wins > 0 ? (trades.filter(t => t.pnl > 0).reduce((sum, t) => sum + t.pnl, 0) / wins) : 0;
  const avgLoss = losses > 0 ? Math.abs(trades.filter(t => t.pnl <= 0).reduce((sum, t) => sum + t.pnl, 0) / losses) : 0;
  const pf = avgLoss > 0 ? ((avgWin * wins) / (avgLoss * losses)).toFixed(2) : (totalPnl > 0 ? 'INF' : '0.00');

  results.push({ ...v, total, winRate, totalPnl: totalPnl.toFixed(2), avgWin: avgWin.toFixed(2), avgLoss: avgLoss.toFixed(2), pf: parseFloat(pf) });
}

results.sort((a, b) => b.pf - a.pf);

console.log('=========================================================================================');
console.log(' 🧠 TOP 10 SMART VARIANTS: UTBot Stack + Professional Filters');
console.log('=========================================================================================');
console.log(`| # | Varianta                          | Trades | Win%  | PnL Total | Avg Win | Avg Loss | PF   |`);
console.log(`|---|-----------------------------------|--------|-------|-----------|---------|----------|------|`);
results.forEach((r, idx) => {
  console.log(`| ${idx + 1} | ${r.name.padEnd(33)} | ${r.total.toString().padEnd(6)} | ${r.winRate.padEnd(5)} | ${r.totalPnl.toString().padStart(9)} | ${r.avgWin.toString().padStart(7)} | ${r.avgLoss.toString().padStart(8)} | ${r.pf.toFixed(2).padStart(4)} |`);
});
console.log('=========================================================================================\n');

console.log('💡 RECOMANDARE: Varianta cu cel mai mare Profit Factor este câștigătoarea.');
console.log('Dacă vrei să implementăm varianta câștigătoare în botul live, spune-mi numărul ei!');
