const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🚀 OPTIMIZATOR UTBOT TOP 10: Testăm 10 variante fine-tuned simultan...\n');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
  });
}

function getATR(startIdx, endIdx) {
  let trSum = 0;
  for (let j = startIdx; j <= endIdx; j++) {
    const h = data[j].high, l = data[j].low, pc = j > 0 ? data[j-1].close : data[j].close;
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return trSum / (endIdx - startIdx + 1);
}

const variants = [
  { id: 1, name: 'UTBot Key=2, Chan=3 (BASELINE)', utKey: 2, chanMult: 3 },
  { id: 2, name: 'UTBot Key=3, Chan=3 (Cleaner)', utKey: 3, chanMult: 3 },
  { id: 3, name: 'UTBot Key=2, Chan=2 (Tighter)', utKey: 2, chanMult: 2 },
  { id: 4, name: 'UTBot Key=3, Chan=4 (Max Runner)', utKey: 3, chanMult: 4 },
  { id: 5, name: 'UTBot Key=1.5, Chan=3 (More Signals)', utKey: 1.5, chanMult: 3 },
  { id: 6, name: 'UTBot Key=2, Chan=4 (Let Run)', utKey: 2, chanMult: 4 },
  { id: 7, name: 'UTBot Key=4, Chan=3 (Ultra Clean)', utKey: 4, chanMult: 3 },
  { id: 8, name: 'UTBot Key=1, Chan=3 (Aggressive)', utKey: 1, chanMult: 3 },
  { id: 9, name: 'UTBot Key=3, Chan=2 (Quick)', utKey: 3, chanMult: 2 },
  { id: 10, name: 'UTBot Key=2.5, Chan=3 (Refined)', utKey: 2.5, chanMult: 3 }
];

const results = [];

for (const v of variants) {
  let trades = [], active = null;
  let utLine = data[0].close, utTrend = 1;

  for (let i = 22; i < data.length - 1; i++) {
    const c = data[i];
    const atr10 = getATR(Math.max(0, i - 9), i);
    const nLoss = v.utKey * atr10;
    
    // 1. UTBot Logic
    let newLine = utTrend === 1 ? c.close - nLoss : c.close + nLoss;
    if (utTrend === 1) {
      utLine = newLine > utLine ? newLine : utLine;
      if (c.close < utLine) { utTrend = -1; utLine = c.close + nLoss; }
    } else {
      utLine = newLine < utLine ? newLine : utLine;
      if (c.close > utLine) { utTrend = 1; utLine = c.close - nLoss; }
    }

    // 2. Chandelier Logic (Length 22)
    let hh = -Infinity, ll = Infinity, trSum = 0;
    for (let j = i - 21; j <= i; j++) {
      if (data[j].high > hh) hh = data[j].high;
      if (data[j].low < ll) ll = data[j].low;
      const pc = j > 0 ? data[j-1].close : data[j].close;
      trSum += Math.max(data[j].high - data[j].low, Math.abs(data[j].high - pc), Math.abs(data[j].low - pc));
    }
    const atr22 = trSum / 22;
    const chanLong = hh - (v.chanMult * atr22);
    const chanShort = ll + (v.chanMult * atr22);

    // 3. Entry Signal (UTBot Flip)
    const prevC = data[i-1];
    const prevUTLine = utTrend === 1 ? Math.max(prevC.close - (v.utKey * getATR(Math.max(0, i-10), i-1)), utLine) : Math.min(prevC.close + (v.utKey * getATR(Math.max(0, i-10), i-1)), utLine);
    // Simplificare flip: dacă trendul s-a schimbat SAU prețul a trecut de linie
    const buySignal = (utTrend === 1 && prevC.close <= prevUTLine && c.close > utLine);
    const sellSignal = (utTrend === -1 && prevC.close >= prevUTLine && c.close < utLine);

    if (!active) {
      if (buySignal) active = { type: 'BUY', entry: c.close, time: c.time, idx: i };
      else if (sellSignal) active = { type: 'SELL', entry: c.close, time: c.time, idx: i };
    }

    // 4. Exit Logic (Chandelier)
    if (active) {
      let exitPrice = c.close, reason = 'EOF';
      if (active.type === 'BUY' && c.close < chanLong) { exitPrice = chanLong; reason = 'CHANDELIER'; }
      else if (active.type === 'SELL' && c.close > chanShort) { exitPrice = chanShort; reason = 'CHANDELIER'; }
      else if (i - active.idx >= 144) { exitPrice = c.close; reason = 'TIME_EXIT'; }

      if (reason !== 'EOF' || i === data.length - 2) {
        const pnl = active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice);
        trades.push({ ...active, exit: exitPrice, pnl, reason });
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
console.log(' 🏆 TOP 10 UTBOT STACK VARIANTS (Ranked by Profit Factor)');
console.log('=========================================================================================');
console.log(`| # | Varianta                          | Trades | Win%  | PnL Total | Avg Win | Avg Loss | PF   |`);
console.log(`|---|-----------------------------------|--------|-------|-----------|---------|----------|------|`);
results.forEach((r, idx) => {
  console.log(`| ${idx + 1} | ${r.name.padEnd(33)} | ${r.total.toString().padEnd(6)} | ${r.winRate.padEnd(5)} | ${r.totalPnl.toString().padStart(9)} | ${r.avgWin.toString().padStart(7)} | ${r.avgLoss.toString().padStart(8)} | ${r.pf.toFixed(2).padStart(4)} |`);
});
console.log('=========================================================================================\n');

console.log('💡 RECOMANDARE: Alege varianta #1 sau #2 pentru cel mai bun echilibru între frecvența trade-urilor și Profit Factor.');
console.log('Dacă vrei să implementăm varianta câștigătoare în botul live, spune-mi numărul ei!');
