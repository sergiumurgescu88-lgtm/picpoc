const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🎯 STRATEGIE FINALĂ: UTBot Key=1.5 + SuperTrend H1 + Chandelier + BE\n');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
    ema21: parseFloat(p[13]) || 0, ema200: parseFloat(p[14]) || 0,
    rsi: parseFloat(p[15]) || 50, atr: parseFloat(p[16]) || 3.0
  });
}

const startDate = new Date(data[0].time).toISOString().split('T')[0];
const endDate = new Date(data[data.length - 1].time).toISOString().split('T')[0];

// Helper: ATR
function getATR(startIdx, endIdx) {
  let trSum = 0;
  for (let j = startIdx; j <= endIdx; j++) {
    const h = data[j].high, l = data[j].low, pc = j > 0 ? data[j-1].close : data[j].close;
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return trSum / (endIdx - startIdx + 1);
}

// Helper: SuperTrend (10, 3) - folosit ca filtru H1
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

// Configurare FINALĂ
const UT_KEY = 1.5;
const CHAN_MULT = 3;
const UT_PERIOD = 10;
const CHAN_PERIOD = 22;

let trades = [], active = null;
let utLine = data[0].close, utTrend = 1;
let dailyStats = {};

for (let i = CHAN_PERIOD; i < data.length - 1; i++) {
  const c = data[i];
  const date = new Date(c.time);
  const hour = date.getUTCHours();
  const dayStr = date.toISOString().split('T')[0];

  if (!dailyStats[dayStr]) dailyStats[dayStr] = { trades: 0, pnl: 0 };

  // 1. UTBot Logic (Key=1.5, Period=10)
  const atrUT = getATR(Math.max(0, i - UT_PERIOD + 1), i);
  const nLoss = UT_KEY * atrUT;
  let newLine = utTrend === 1 ? c.close - nLoss : c.close + nLoss;
  if (utTrend === 1) {
    utLine = newLine > utLine ? newLine : utLine;
    if (c.close < utLine) { utTrend = -1; utLine = c.close + nLoss; }
  } else {
    utLine = newLine < utLine ? newLine : utLine;
    if (c.close > utLine) { utTrend = 1; utLine = c.close - nLoss; }
  }

  // 2. Chandelier Logic (Length 22, Mult=3)
  let hh = -Infinity, ll = Infinity, trSum = 0;
  for (let j = i - CHAN_PERIOD + 1; j <= i; j++) {
    if (data[j].high > hh) hh = data[j].high;
    if (data[j].low < ll) ll = data[j].low;
    const pc = j > 0 ? data[j-1].close : data[j].close;
    trSum += Math.max(data[j].high - data[j].low, Math.abs(data[j].high - pc), Math.abs(data[j].low - pc));
  }
  const atrChan = trSum / CHAN_PERIOD;
  const chanLong = hh - (CHAN_MULT * atrChan);
  const chanShort = ll + (CHAN_MULT * atrChan);

  // 3. Entry Signal (UTBot Flip)
  const buySignal = (utTrend === 1 && data[i-1].close <= utLine && c.close > utLine);
  const sellSignal = (utTrend === -1 && data[i-1].close >= utLine && c.close < utLine);

  // 4. Filtru SuperTrend (doar în direcția trendului)
  const stAgrees = (buySignal && superTrend[i].trend === 1) || (sellSignal && superTrend[i].trend === -1);
  
  if (!active && buySignal && stAgrees) {
    active = { type: 'BUY', entry: c.close, time: c.time, idx: i, sl: chanLong, beSet: false };
  } else if (!active && sellSignal && stAgrees) {
    active = { type: 'SELL', entry: c.close, time: c.time, idx: i, sl: chanShort, beSet: false };
  }

  // 5. Exit Logic
  if (active) {
    let exitPrice = c.close, reason = 'EOF';
    
    // Chandelier Exit
    if (active.type === 'BUY' && c.close < chanLong) { exitPrice = chanLong; reason = 'CHANDELIER'; }
    else if (active.type === 'SELL' && c.close > chanShort) { exitPrice = chanShort; reason = 'CHANDELIER'; }
    
    // Break-Even la +1 ATR (protecție mai rapidă)
    if (!active.beSet) {
      const profit = active.type === 'BUY' ? (c.close - active.entry) : (active.entry - c.close);
      if (profit >= 1.0 * c.atr) {
        active.sl = active.entry;
        active.beSet = true;
      }
    }

    // Time Exit (6 ore = 72 lumânări M5)
    if (i - active.idx >= 72 && reason === 'EOF') {
      exitPrice = c.close; reason = 'TIME_EXIT';
    }

    if (reason !== 'EOF' || i === data.length - 2) {
      const pnl = active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice);
      trades.push({ ...active, exit: exitPrice, pnl, reason, time: active.time });
      
      // Update daily stats
      const tradeDay = new Date(active.time).toISOString().split('T')[0];
      if (dailyStats[tradeDay]) {
        dailyStats[tradeDay].trades++;
        dailyStats[tradeDay].pnl += pnl;
      }
      active = null;
    }
  }
}

// Statistici
const wins = trades.filter(t => t.pnl > 0).length;
const losses = trades.filter(t => t.pnl <= 0).length;
const total = trades.length;
const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
const totalPnl = trades.reduce((sum, t) => sum + t.pnl, 0);
const avgWin = wins > 0 ? (trades.filter(t => t.pnl > 0).reduce((sum, t) => sum + t.pnl, 0) / wins) : 0;
const avgLoss = losses > 0 ? Math.abs(trades.filter(t => t.pnl <= 0).reduce((sum, t) => sum + t.pnl, 0) / losses) : 0;
const pf = avgLoss > 0 ? ((avgWin * wins) / (avgLoss * losses)).toFixed(2) : (totalPnl > 0 ? 'INF' : '0.00');

// Statistici zilnice
const tradingDays = Object.keys(dailyStats).filter(d => dailyStats[d].trades > 0).length;
const totalDays = Object.keys(dailyStats).length;
const avgTradesPerDay = totalDays > 0 ? (total / totalDays).toFixed(2) : 0;
const avgPnlPerDay = totalDays > 0 ? (totalPnl / totalDays).toFixed(2) : 0;

console.log('=========================================================================================');
console.log(' 🎯 STRATEGIE FINALĂ: UTBot Key=1.5 + SuperTrend + Chandelier + BreakEven');
console.log('=========================================================================================');
console.log(`📅 Perioada: ${startDate} până la ${endDate} (${totalDays} zile totale)`);
console.log(`📊 Zile cu activitate: ${tradingDays} zile`);
console.log(`🎯 Media Trade-uri / Zi: ${avgTradesPerDay} (Total: ${total} trade-uri)`);
console.log(`💰 Media PnL / Zi: ${avgPnlPerDay} USD`);
console.log('-----------------------------------------------------------------------------------------');
console.log(`✅ Câștiguri: ${wins} (${winRate}%) | ❌ Pierderi: ${losses} (${(100-winRate).toFixed(1)}%)`);
console.log(`💰 PnL Total: ${totalPnl.toFixed(2)} USD`);
console.log(`📈 Avg Win: ${avgWin.toFixed(2)} USD | 📉 Avg Loss: ${avgLoss.toFixed(2)} USD`);
console.log(`📊 Profit Factor: ${pf}`);
console.log('=========================================================================================\n');

console.log('📋 DETALII TRADE-URI (Primele 5 și Ultimele 5):');
console.log('-----------------------------------------------------------------------------------------');
trades.slice(0, 5).forEach((t, idx) => {
  const dateStr = new Date(t.time).toISOString().replace('T', ' ').substring(0, 19);
  console.log(`[${dateStr}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | Exit: ${t.exit.toFixed(2)} | PnL: ${t.pnl > 0 ? '+' : ''}${t.pnl.toFixed(2)} | ${t.reason}`);
});
console.log('...');
trades.slice(-5).forEach((t, idx) => {
  const dateStr = new Date(t.time).toISOString().replace('T', ' ').substring(0, 19);
  console.log(`[${dateStr}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | Exit: ${t.exit.toFixed(2)} | PnL: ${t.pnl > 0 ? '+' : ''}${t.pnl.toFixed(2)} | ${t.reason}`);
});
console.log('=========================================================================================\n');

// Top 5 zile cele mai profitabile
const sortedDays = Object.entries(dailyStats)
  .filter(([day, stats]) => stats.trades > 0)
  .sort((a, b) => b[1].pnl - a[1].pnl)
  .slice(0, 5);

console.log('🏆 TOP 5 ZILE CELE MAI PROFITABILE:');
sortedDays.forEach(([day, stats], idx) => {
  console.log(`${idx + 1}. ${day} | Trade-uri: ${stats.trades} | PnL: +${stats.pnl.toFixed(2)} USD`);
});

// Verifică dacă îndeplinește cerințele FTMO
console.log('\n=========================================================================================');
console.log(' 📊 VERIFICARE CERINȚE FTMO 50K:');
console.log('=========================================================================================');
console.log(`✅ Minim 1 trade/zi: ${parseFloat(avgTradesPerDay) >= 1 ? 'DA' : 'NU'} (${avgTradesPerDay} trade-uri/zi)`);
console.log(`✅ Profit Factor > 1.5: ${parseFloat(pf) >= 1.5 ? 'DA' : 'NU'} (PF: ${pf})`);
console.log(`✅ Profit total pozitiv: ${totalPnl > 0 ? 'DA' : 'NU'} (${totalPnl.toFixed(2)} USD)`);
console.log('=========================================================================================');
