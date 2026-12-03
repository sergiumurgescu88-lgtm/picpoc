const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🚀 PF MAXIMIZER: Testăm cele mai bune 5 configurații empirice...\n');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
    ema200: parseFloat(p[14]) || 0, atr: parseFloat(p[16]) || 3.0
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

// Cele 5 configurații de testat
const configs = [
  { id: 1, name: 'A. UTBot Key=3, Chan=2 (Câștigătorul Empiric PF 3.19)', utKey: 3, chanMult: 2, filter: 'none' },
  { id: 2, name: 'B. UTBot Key=3, Chan=2 + EMA200 Filter', utKey: 3, chanMult: 2, filter: 'ema200' },
  { id: 3, name: 'C. UTBot Key=2, Chan=2 (Echilibrat, PF 2.18)', utKey: 2, chanMult: 2, filter: 'none' },
  { id: 4, name: 'D. UTBot Key=2, Chan=2 + EMA200 Filter', utKey: 2, chanMult: 2, filter: 'ema200' },
  { id: 5, name: 'E. UTBot Key=3, Chan=3 (Setarea exactă din doc)', utKey: 3, chanMult: 3, filter: 'none' }
];

const results = [];

for (const cfg of configs) {
  let trades = [], active = null;
  let utLine = data[0].close, utTrend = 1;

  for (let i = 22; i < data.length - 1; i++) {
    const c = data[i];
    
    // 1. UTBot Logic
    const atrUT = getATR(Math.max(0, i - 9), i);
    const nLoss = cfg.utKey * atrUT;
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
    const atrChan = trSum / 22;
    const chanLong = hh - (cfg.chanMult * atrChan);
    const chanShort = ll + (cfg.chanMult * atrChan);

    // 3. Entry Signal
    const buySignal = (utTrend === 1 && data[i-1].close <= utLine && c.close > utLine);
    const sellSignal = (utTrend === -1 && data[i-1].close >= utLine && c.close < utLine);

    // 4. Filtre
    let canEnter = true;
    if (cfg.filter === 'ema200') {
      if (buySignal && c.close < c.ema200) canEnter = false;
      if (sellSignal && c.close > c.ema200) canEnter = false;
    }

    if (!active && canEnter) {
      if (buySignal) active = { type: 'BUY', entry: c.close, time: c.time, idx: i };
      else if (sellSignal) active = { type: 'SELL', entry: c.close, time: c.time, idx: i };
    }

    // 5. Exit Logic (Chandelier)
    if (active) {
      let exitPrice = c.close, reason = 'EOF';
      if (active.type === 'BUY' && c.close < chanLong) { exitPrice = chanLong; reason = 'CHANDELIER'; }
      else if (active.type === 'SELL' && c.close > chanShort) { exitPrice = chanShort; reason = 'CHANDELIER'; }
      else if (i - active.idx >= 144) { exitPrice = c.close; reason = 'TIME_EXIT'; } // 12 ore

      if (reason !== 'EOF' || i === data.length - 2) {
        const pnl = active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice);
        trades.push({ ...active, exit: exitPrice, pnl, reason });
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

  results.push({ ...cfg, total, winRate, totalPnl: totalPnl.toFixed(2), avgWin: avgWin.toFixed(2), avgLoss: avgLoss.toFixed(2), pf: parseFloat(pf) });
}

// Sortează după Profit Factor descrescător
results.sort((a, b) => b.pf - a.pf);

console.log('=========================================================================================');
console.log(' 🏆 TOP 5 CONFIGURAȚII PENTRU PROFIT FACTOR MAXIM');
console.log('=========================================================================================');
console.log(`| # | Configurație                              | Trades | Win%  | PnL Total | Avg Win | Avg Loss | PF   |`);
console.log(`|---|-------------------------------------------|--------|-------|-----------|---------|----------|------|`);
results.forEach((r, idx) => {
  const medal = idx === 0 ? '🥇' : (idx === 1 ? '🥈' : (idx === 2 ? '🥉' : '  '));
  console.log(`| ${idx + 1} | ${medal} ${r.name.padEnd(39)} | ${r.total.toString().padEnd(6)} | ${r.winRate.padEnd(5)} | ${r.totalPnl.toString().padStart(9)} | ${r.avgWin.toString().padStart(7)} | ${r.avgLoss.toString().padStart(8)} | ${r.pf.toFixed(2).padStart(4)} |`);
});
console.log('=========================================================================================\n');

console.log('💡 RECOMANDARE FINALĂ:');
console.log(`Varianta 🥇 are cel mai mare Profit Factor (${results[0].pf}).`);
console.log(`Aceasta înseamnă că pentru fiecare 1 USD riscat, strategia returnează ${results[0].pf} USD în medie.`);
console.log('Dacă vrei să implementăm exact varianta 🥇 în codul de trading live, spune-mi și o izolăm cu toate detaliile!');
