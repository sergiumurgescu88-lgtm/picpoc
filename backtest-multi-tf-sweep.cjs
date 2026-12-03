const fs = require('fs');
const m5Path = '/root/aurumdesk/backtest/data/2025_2026_ohlcv.json';
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(m5Path) || !fs.existsSync(csvPath)) { console.log('❌ Lipsesc datele'); process.exit(1); }
console.log('🏛️ Încărcare M5 + M15 (cu indicatori) pentru Multi-TF Sweep...');

const m5 = JSON.parse(fs.readFileSync(m5Path, 'utf8'));
const csvLines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const m15 = [];
for (let i = 1; i < csvLines.length; i++) {
  const p = csvLines[i].split(',');
  m15.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
    ema9: parseFloat(p[12]) || 0, ema21: parseFloat(p[13]) || 0, ema200: parseFloat(p[14]) || 0,
    rsi: parseFloat(p[15]) || 50, atr: parseFloat(p[16]) || 3.0
  });
}
console.log(`✅ M5: ${m5.length} lumânări | M15: ${m15.length} lumânări`);

// Index M15 pentru lookup rapid
function getM15(timeMs) {
  let lo = 0, hi = m15.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (m15[mid].time <= timeMs && timeMs < m15[mid].time + 900000) return m15[mid];
    if (m15[mid].time > timeMs) hi = mid - 1; else lo = mid + 1;
  }
  return null;
}

let trades = [], active = null;
let tokyoH = 0, tokyoL = 999999, londonH = 0, londonL = 999999;
let lastDay = -1, tradedToday = false, fallbackDone = false;

for (let i = 50; i < m5.length - 1; i++) {
  const c = m5[i];
  const timeMs = parseFloat(c[0]);
  const high = parseFloat(c[2]), low = parseFloat(c[3]), close = parseFloat(c[4]);
  const date = new Date(timeMs);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();

  if (day !== lastDay) {
    tokyoH = 0; tokyoL = 999999; londonH = 0; londonL = 999999;
    lastDay = day; tradedToday = false; fallbackDone = false;
  }

  // 1. Construim range-urile pe sesiuni
  if (hour >= 0 && hour < 6) { // Tokyo/Singapore
    if (high > tokyoH) tokyoH = high;
    if (low < tokyoL) tokyoL = low;
  } else if (hour >= 7 && hour < 12) { // London/Frankfurt
    if (high > londonH) londonH = high;
    if (low < londonL) londonL = low;
  }

  const m15c = getM15(timeMs);
  if (!m15c || !m15c.ema21 || !m15c.ema200) continue;
  const bullishTrend = m15c.close > m15c.ema21 && m15c.ema21 > m15c.ema200;
  const bearishTrend = m15c.close < m15c.ema21 && m15c.ema21 < m15c.ema200;
  const atr = m15c.atr || 3.0;

  // 2. Gestionare poziție activă
  if (active) {
    let exitPrice = close, reason = 'EOF';
    if (active.type === 'BUY') {
      if (low <= active.sl) { exitPrice = active.sl; reason = 'SL'; }
      else if (high >= active.tp) { exitPrice = active.tp; reason = 'TP'; }
    } else {
      if (high >= active.sl) { exitPrice = active.sl; reason = 'SL'; }
      else if (low <= active.tp) { exitPrice = active.tp; reason = 'TP'; }
    }
    if (reason !== 'EOF') {
      trades.push({ ...active, exit: exitPrice, pnl: active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice), reason, time: timeMs });
      active = null;
    }
    continue;
  }

  // 3. Setup-uri pe sesiuni (doar dacă nu am tranzacționat azi)
  if (!tradedToday) {
    // London Sweep al Tokyo Range (07:00 - 11:00 UTC)
    if (hour >= 7 && hour < 11 && tokyoH > 0 && tokyoL < 999999) {
      if (low < tokyoL && close > tokyoL && bullishTrend) {
        active = { type: 'BUY', entry: close, time: timeMs, sl: low - (atr * 0.5), tp: close + (atr * 2.5) };
        tradedToday = true;
      } else if (high > tokyoH && close < tokyoH && bearishTrend) {
        active = { type: 'SELL', entry: close, time: timeMs, sl: high + (atr * 0.5), tp: close - (atr * 2.5) };
        tradedToday = true;
      }
    }
    // NY Sweep al London Range (13:00 - 16:00 UTC)
    if (!tradedToday && hour >= 13 && hour < 16 && londonH > 0 && londonL < 999999) {
      if (low < londonL && close > londonL && bullishTrend) {
        active = { type: 'BUY', entry: close, time: timeMs, sl: low - (atr * 0.5), tp: close + (atr * 2.5) };
        tradedToday = true;
      } else if (high > londonH && close < londonH && bearishTrend) {
        active = { type: 'SELL', entry: close, time: timeMs, sl: high + (atr * 0.5), tp: close - (atr * 2.5) };
        tradedToday = true;
      }
    }
  }

  // 4. Fallback: Breakout M15 cu trend (după 18:00 UTC dacă nu am trade)
  if (!tradedToday && !fallbackDone && hour >= 18 && hour < 20) {
    if (bullishTrend && close > m15c.ema9) {
      active = { type: 'BUY', entry: close, time: timeMs, sl: close - (atr * 1.5), tp: close + (atr * 2.5) };
      tradedToday = true; fallbackDone = true;
    } else if (bearishTrend && close < m15c.ema9) {
      active = { type: 'SELL', entry: close, time: timeMs, sl: close + (atr * 1.5), tp: close - (atr * 2.5) };
      tradedToday = true; fallbackDone = true;
    }
  }
}

if (active) {
  const lastC = m5[m5.length - 1];
  const lastClose = parseFloat(lastC[4]);
  trades.push({ ...active, exit: lastClose, pnl: active.type === 'BUY' ? (lastClose - active.entry) : (active.entry - lastClose), reason: 'EOF', time: parseFloat(lastC[0]) });
}

let wins = 0, losses = 0, totalPnl = 0;
trades.forEach(t => { if (t.pnl > 0) wins++; else losses++; totalPnl += t.pnl; });

console.log('\n=================================================================================');
console.log('  🏛️ MULTI-TF SWEEP: M15 Trend + Sesiuni (Tokyo/London/NY) + M5 Entry');
console.log('=================================================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
if (trades.length > 0) {
  console.log(`✅ Câștiguri: ${wins} (${(wins/trades.length*100).toFixed(1)}%) | ❌ Pierderi: ${losses} (${(losses/trades.length*100).toFixed(1)}%)`);
  console.log(`💰 PnL Total: ${totalPnl.toFixed(2)} USD`);
  const avgWin = wins > 0 ? trades.filter(t=>t.pnl>0).reduce((a,b)=>a+b.pnl,0)/wins : 0;
  const avgLoss = losses > 0 ? Math.abs(trades.filter(t=>t.pnl<0).reduce((a,b)=>a+b.pnl,0)/losses) : 0;
  console.log(`📈 Avg Win: ${avgWin.toFixed(2)} USD | 📉 Avg Loss: ${avgLoss.toFixed(2)} USD`);
  console.log(`📊 Profit Factor: ${avgLoss > 0 ? ((avgWin * wins) / (avgLoss * losses)).toFixed(2) : 'N/A'}`);
}
console.log('=================================================================================\n');

if (trades.length > 0) {
  console.log('Ultimele 5 tranzacții:');
  trades.slice(-5).forEach(t => {
    const dateStr = new Date(t.time).toISOString().replace('T', ' ').substring(0, 19);
    console.log(`[${dateStr}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | Exit: ${t.exit.toFixed(2)} | PnL: ${t.pnl.toFixed(2)} | ${t.reason}`);
  });
}
