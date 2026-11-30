const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🎯 STRATEGIE 4TP + BREAK-EVEN PROGRESIV: UTBot + SuperTrend + Chandelier\n');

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

// Helper: SuperTrend (10, 3)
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

// Configurare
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

  // 1. UTBot Logic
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

  // 2. Chandelier Logic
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

  // 3. Entry Signal
  const buySignal = (utTrend === 1 && data[i-1].close <= utLine && c.close > utLine);
  const sellSignal = (utTrend === -1 && data[i-1].close >= utLine && c.close < utLine);
  const stAgrees = (buySignal && superTrend[i].trend === 1) || (sellSignal && superTrend[i].trend === -1);
  
  if (!active && buySignal && stAgrees) {
    const atr = c.atr || 3.0;
    active = { 
      type: 'BUY', entry: c.close, time: c.time, idx: i, 
      sl: chanLong,
      tp1: c.close + (atr * 1.5),
      tp2: c.close + (atr * 3.0),
      tp3: c.close + (atr * 5.0),
      tp4: c.close + (atr * 8.0),
      tp1Hit: false, tp2Hit: false, tp3Hit: false, tp4Hit: false,
      remainingSize: 1.0 // 100% din poziție
    };
  } else if (!active && sellSignal && stAgrees) {
    const atr = c.atr || 3.0;
    active = { 
      type: 'SELL', entry: c.close, time: c.time, idx: i,
      sl: chanShort,
      tp1: c.close - (atr * 1.5),
      tp2: c.close - (atr * 3.0),
      tp3: c.close - (atr * 5.0),
      tp4: c.close - (atr * 8.0),
      tp1Hit: false, tp2Hit: false, tp3Hit: false, tp4Hit: false,
      remainingSize: 1.0
    };
  }

  // 4. Exit Logic cu 4 TP-uri și Break-Even Progresiv
  if (active) {
    let totalPnl = 0;
    let closed = false;
    let exitReason = 'EOF';

    // Verifică TP1 (25% din poziție)
    if (!active.tp1Hit) {
      if ((active.type === 'BUY' && c.high >= active.tp1) || (active.type === 'SELL' && c.low <= active.tp1)) {
        const pnl = active.type === 'BUY' ? (active.tp1 - active.entry) : (active.entry - active.tp1);
        totalPnl += pnl * 0.25;
        active.tp1Hit = true;
        active.remainingSize -= 0.25;
      }
    }

    // Verifică TP2 (încă 25%) + Break-even la Entry
    if (!active.tp2Hit && active.tp1Hit) {
      if ((active.type === 'BUY' && c.high >= active.tp2) || (active.type === 'SELL' && c.low <= active.tp2)) {
        const pnl = active.type === 'BUY' ? (active.tp2 - active.entry) : (active.entry - active.tp2);
        totalPnl += pnl * 0.25;
        active.tp2Hit = true;
        active.remainingSize -= 0.25;
        // Break-even: mută SL la Entry
        active.sl = active.entry;
      }
    }

    // Verifică TP3 (încă 25%) + Break-even la TP1
    if (!active.tp3Hit && active.tp2Hit) {
      if ((active.type === 'BUY' && c.high >= active.tp3) || (active.type === 'SELL' && c.low <= active.tp3)) {
        const pnl = active.type === 'BUY' ? (active.tp3 - active.entry) : (active.entry - active.tp3);
        totalPnl += pnl * 0.25;
        active.tp3Hit = true;
        active.remainingSize -= 0.25;
        // Break-even: mută SL la TP1
        active.sl = active.tp1;
      }
    }

    // Verifică TP4 (ultimii 25%) + Break-even la TP2
    if (!active.tp4Hit && active.tp3Hit) {
      if ((active.type === 'BUY' && c.high >= active.tp4) || (active.type === 'SELL' && c.low <= active.tp4)) {
        const pnl = active.type === 'BUY' ? (active.tp4 - active.entry) : (active.entry - active.tp4);
        totalPnl += pnl * 0.25;
        active.tp4Hit = true;
        active.remainingSize -= 0.25;
        // Break-even: mută SL la TP2
        active.sl = active.tp2;
        closed = true;
        exitReason = 'TP4_COMPLETE';
      }
    }

    // Chandelier Exit pe restul poziției
    if (!closed && active.remainingSize > 0) {
      if ((active.type === 'BUY' && c.close < active.sl) || (active.type === 'SELL' && c.close > active.sl)) {
        const exitPrice = active.sl;
        const pnl = active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice);
        totalPnl += pnl * active.remainingSize;
        closed = true;
        exitReason = active.tp1Hit ? 'BE_OR_TRAILING' : 'CHANDELIER';
      }
    }

    // Time Exit (8 ore)
    if (!closed && i - active.idx >= 96) {
      const pnl = active.type === 'BUY' ? (c.close - active.entry) : (active.entry - c.close);
      totalPnl += pnl * active.remainingSize;
      closed = true;
      exitReason = 'TIME_EXIT';
    }

    if (closed || i === data.length - 2) {
      trades.push({ ...active, pnl: totalPnl, reason: exitReason, time: active.time });
      
      const tradeDay = new Date(active.time).toISOString().split('T')[0];
      if (dailyStats[tradeDay]) {
        dailyStats[tradeDay].trades++;
        dailyStats[tradeDay].pnl += totalPnl;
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

const tradingDays = Object.keys(dailyStats).filter(d => dailyStats[d].trades > 0).length;
const totalDays = Object.keys(dailyStats).length;
const avgTradesPerDay = totalDays > 0 ? (total / totalDays).toFixed(2) : 0;
const avgPnlPerDay = totalDays > 0 ? (totalPnl / totalDays).toFixed(2) : 0;

console.log('=========================================================================================');
console.log(' 🎯 STRATEGIE 4TP + BREAK-EVEN PROGRESIV');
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
  console.log(`[${dateStr}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | PnL: ${t.pnl > 0 ? '+' : ''}${t.pnl.toFixed(2)} | ${t.reason}`);
});
console.log('...');
trades.slice(-5).forEach((t, idx) => {
  const dateStr = new Date(t.time).toISOString().replace('T', ' ').substring(0, 19);
  console.log(`[${dateStr}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | PnL: ${t.pnl > 0 ? '+' : ''}${t.pnl.toFixed(2)} | ${t.reason}`);
});
console.log('=========================================================================================\n');

const sortedDays = Object.entries(dailyStats)
  .filter(([day, stats]) => stats.trades > 0)
  .sort((a, b) => b[1].pnl - a[1].pnl)
  .slice(0, 5);

console.log('🏆 TOP 5 ZILE CELE MAI PROFITABILE:');
sortedDays.forEach(([day, stats], idx) => {
  console.log(`${idx + 1}. ${day} | Trade-uri: ${stats.trades} | PnL: +${stats.pnl.toFixed(2)} USD`);
});

console.log('\n=========================================================================================');
console.log(' 📊 VERIFICARE CERINȚE FTMO 50K:');
console.log('=========================================================================================');
console.log(`✅ Minim 1 trade/zi: ${parseFloat(avgTradesPerDay) >= 1 ? 'DA' : 'NU'} (${avgTradesPerDay} trade-uri/zi)`);
console.log(`✅ Profit Factor > 3.0: ${parseFloat(pf) >= 3.0 ? 'DA' : 'NU'} (PF: ${pf})`);
console.log(`✅ Profit total pozitiv: ${totalPnl > 0 ? 'DA' : 'NU'} (${totalPnl.toFixed(2)} USD)`);
console.log('=========================================================================================');
