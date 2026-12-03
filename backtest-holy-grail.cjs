const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🏆 HOLY GRAIL: SuperTrend + RSI Extreme + Chandelier Trail...');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
    rsi: parseFloat(p[15]) || 50, atr: parseFloat(p[16]) || 3.0
  });
}
console.log(`✅ Încărcate ${data.length} lumânări`);

// === CALCUL SUPERTREND (H1 proxy - agregăm 12 lumânări M5) ===
function calcSuperTrend(data, period = 10, mult = 3) {
  const st = []; let trend = 1, upperBand = 0, lowerBand = 0;
  for (let i = 0; i < data.length; i++) {
    if (i < period) { st.push({ trend: 1, line: 0 }); continue; }
    // ATR manual
    let trSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const h = data[j].high, l = data[j].low, pc = data[j-1].close;
      trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    const atr = trSum / period;
    const hl2 = (data[i].high + data[i].low) / 2;
    let basicUpper = hl2 + (mult * atr);
    let basicLower = hl2 - (mult * atr);
    
    upperBand = (basicUpper < upperBand || data[i-1].close > upperBand) ? basicUpper : upperBand;
    lowerBand = (basicLower > lowerBand || data[i-1].close < lowerBand) ? basicLower : lowerBand;
    
    if (st[i-1].trend === 1) {
      trend = data[i].close < lowerBand ? -1 : 1;
    } else {
      trend = data[i].close > upperBand ? 1 : -1;
    }
    st.push({ trend, line: trend === 1 ? lowerBand : upperBand });
  }
  return st;
}

// === CALCUL CHANDELIER EXIT ===
function calcChandelier(data, period = 22, mult = 3) {
  const ch = [];
  for (let i = 0; i < data.length; i++) {
    if (i < period) { ch.push({ long: 0, short: 999999 }); continue; }
    let hh = -Infinity, ll = Infinity, trSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      if (data[j].high > hh) hh = data[j].high;
      if (data[j].low < ll) ll = data[j].low;
      const pc = j > 0 ? data[j-1].close : data[j].close;
      trSum += Math.max(data[j].high - data[j].low, Math.abs(data[j].high - pc), Math.abs(data[j].low - pc));
    }
    const atr = trSum / period;
    ch.push({ long: hh - (mult * atr), short: ll + (mult * atr) });
  }
  return ch;
}

const st = calcSuperTrend(data, 10, 3);
const ch = calcChandelier(data, 22, 3);

let trades = [], active = null, lastDay = -1, tradedToday = 0;
let chTrailLong = 0, chTrailShort = 999999;

for (let i = 50; i < data.length - 1; i++) {
  const c = data[i];
  const date = new Date(c.time);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();
  
  if (day !== lastDay) { lastDay = day; tradedToday = 0; }
  const inSession = (hour >= 7 && hour < 12) || (hour >= 13 && hour < 18);

  // Update Chandelier trailing (doar în favoarea ta)
  if (ch[i].long > chTrailLong) chTrailLong = ch[i].long;
  if (ch[i].short < chTrailShort) chTrailShort = ch[i].short;

  // === GESTIUNE POZIȚIE ACTIVĂ ===
  if (active) {
    let exitPrice = c.close, reason = 'EOF';
    
    // Stop Loss inițial
    if (active.type === 'BUY' && c.low <= active.sl) { exitPrice = active.sl; reason = 'SL'; }
    else if (active.type === 'SELL' && c.high >= active.sl) { exitPrice = active.sl; reason = 'SL'; }
    // Chandelier trailing stop (preia controlul după +1.5 ATR profit)
    else if (active.type === 'BUY' && active.trailActive && c.close < chTrailLong) {
      exitPrice = chTrailLong; reason = 'CHANDELIER_EXIT';
    }
    else if (active.type === 'SELL' && active.trailActive && c.close > chTrailShort) {
      exitPrice = chTrailShort; reason = 'CHANDELIER_EXIT';
    }
    // Activează trailing după +1.5 ATR
    else if (active.type === 'BUY' && c.close >= active.entry + (active.atrEntry * 1.5)) active.trailActive = true;
    else if (active.type === 'SELL' && c.close <= active.entry - (active.atrEntry * 1.5)) active.trailActive = true;
    // Time exit: 12 ore
    else if (i - active.idx >= 144) { exitPrice = c.close; reason = 'TIME_EXIT'; }

    if (reason !== 'EOF') {
      const pnl = active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice);
      trades.push({ ...active, exit: exitPrice, pnl, reason, time: active.time });
      active = null;
      tradedToday++;
    }
    continue;
  }

  // === SETUP: SuperTrend + RSI Extreme + Sesiune ===
  if (!inSession || tradedToday >= 2) continue;
  const trend = st[i].trend; // 1 = bullish, -1 = bearish
  const atr = c.atr || 3.0;

  // BUY: SuperTrend bullish + RSI a fost < 30 recent + acum > 35
  if (trend === 1 && c.rsi > 35 && c.rsi < 55) {
    let wasOversold = false;
    for (let j = Math.max(0, i - 15); j < i; j++) {
      if (data[j].rsi < 30) { wasOversold = true; break; }
    }
    if (wasOversold) {
      active = { type: 'BUY', entry: c.close, time: c.time, sl: c.close - (atr * 1.5), tp: c.close + (atr * 4.5), atrEntry: atr, idx: i, trailActive: false };
      chTrailLong = ch[i].long; // Reset Chandelier
    }
  }
  // SELL: SuperTrend bearish + RSI a fost > 70 recent + acum < 65
  else if (trend === -1 && c.rsi < 65 && c.rsi > 45) {
    let wasOverbought = false;
    for (let j = Math.max(0, i - 15); j < i; j++) {
      if (data[j].rsi > 70) { wasOverbought = true; break; }
    }
    if (wasOverbought) {
      active = { type: 'SELL', entry: c.close, time: c.time, sl: c.close + (atr * 1.5), tp: c.close - (atr * 4.5), atrEntry: atr, idx: i, trailActive: false };
      chTrailShort = ch[i].short; // Reset Chandelier
    }
  }
}

if (active) {
  const lastC = data[data.length - 1];
  trades.push({ ...active, exit: lastC.close, pnl: active.type === 'BUY' ? (lastC.close - active.entry) : (active.entry - lastC.close), reason: 'EOF', time: active.time });
}

let wins = 0, losses = 0, totalPnl = 0;
trades.forEach(t => { if (t.pnl > 0) wins++; else losses++; totalPnl += t.pnl; });

console.log('\n=================================================================================');
console.log('  🏆 HOLY GRAIL: SuperTrend + RSI Extreme + Chandelier Trailing');
console.log('=================================================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
if (trades.length > 0) {
  console.log(`✅ Câștiguri: ${wins} (${(wins/trades.length*100).toFixed(1)}%) | ❌ Pierderi: ${losses} (${(losses/trades.length*100).toFixed(1)}%)`);
  console.log(`💰 PnL Total: ${totalPnl.toFixed(2)} USD`);
  const avgWin = wins > 0 ? trades.filter(t=>t.pnl>0).reduce((a,b)=>a+b.pnl,0)/wins : 0;
  const avgLoss = losses > 0 ? Math.abs(trades.filter(t=>t.pnl<0).reduce((a,b)=>a+b.pnl,0)/losses) : 0;
  console.log(`📈 Avg Win: ${avgWin.toFixed(2)} USD | 📉 Avg Loss: ${avgLoss.toFixed(2)} USD`);
  console.log(`📊 Profit Factor: ${avgLoss > 0 ? ((avgWin * wins) / (avgLoss * losses)).toFixed(2) : 'N/A'}`);
  // Statistici Chandelier
  const chExits = trades.filter(t => t.reason === 'CHANDELIER_EXIT').length;
  console.log(`🎯 Exits prin Chandelier: ${chExits} (${(chExits/trades.length*100).toFixed(1)}%)`);
}
console.log('=================================================================================\n');

if (trades.length > 0) {
  console.log('Ultimele 5 tranzacții:');
  trades.slice(-5).forEach(t => {
    const dateStr = new Date(t.time).toISOString().replace('T', ' ').substring(0, 19);
    console.log(`[${dateStr}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | Exit: ${t.exit.toFixed(2)} | PnL: ${t.pnl.toFixed(2)} | ${t.reason}`);
  });
}
