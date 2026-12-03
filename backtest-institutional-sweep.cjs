const fs = require('fs');
const filePath = '/root/aurumdesk/backtest/data/2025_2026_ohlcv.json';

if (!fs.existsSync(filePath)) { console.log('❌ Fișierul nu există:', filePath); process.exit(1); }
console.log('🏛️ Încărcare date M5 pentru Multi-Session Liquidity Sweep (Format Array Corectat)...');
const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

let totalR = 0, peakR = 0, maxDD = 0, trades = [], active = null;
let asianHigh = 0, asianLow = 99999, lastDay = -1;

for (let i = 100; i < data.length - 1; i++) {
  const c = data[i];
  const timeMs = parseFloat(c[0]);
  const high = parseFloat(c[2]);
  const low = parseFloat(c[3]);
  const close = parseFloat(c[4]);
  
  const date = new Date(timeMs);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();

  // 1. Resetare Zilnică și Calculare Asian Range (00:00 - 07:59 UTC)
  if (day !== lastDay) { asianHigh = 0; asianLow = 99999; lastDay = day; }
  if (hour >= 0 && hour < 8) {
    if (high > asianHigh) asianHigh = high;
    if (low < asianLow) asianLow = low;
  }

  // 2. Kill Zones (Ferestrele de Execuție)
  const isLondonKZ = (hour >= 8 && hour < 11); // 08:00 - 10:59 UTC
  const isNYKZ = (hour >= 13 && hour < 16);    // 13:00 - 15:59 UTC
  const inKillZone = isLondonKZ || isNYKZ;

  // 3. Gestionare Poziție
  if (active) {
    let closed = false, tradeR = 0, reason = '';
    if ((active.dir === 'SELL' && high >= active.sl) || (active.dir === 'BUY' && low <= active.sl)) {
      tradeR = -1.0; reason = 'SL_STRUCTURAL'; closed = true;
    } else if ((active.dir === 'SELL' && low <= active.tp) || (active.dir === 'BUY' && high >= active.tp)) {
      tradeR = 2.5; reason = 'TP_2.5R'; closed = true;
    } else if (i - active.idx >= 18) { // Time Exit: 90 minute (18 lumânări M5)
      tradeR = (active.dir === 'BUY' ? (close - active.entry) : (active.entry - close)) / active.risk;
      reason = 'TIME_EXIT'; closed = true;
    }

    if (closed) {
      totalR += tradeR;
      if (totalR > peakR) peakR = totalR;
      if ((peakR - totalR) > maxDD) maxDD = peakR - totalR;
      trades.push({ r: tradeR, reason, time: timeMs });
      active = null;
    }
  }

  // 4. Detectare Setup: Session Sweep
  if (!active && inKillZone && asianHigh > 0 && asianLow < 99999) {
    if (low < asianLow && close > asianLow) { // Sweep Asian Low -> BUY
      const risk = (close - low) + 1.0;
      active = { dir: 'BUY', entry: close, sl: low - 1.0, tp: close + (risk * 2.5), risk, idx: i };
    } else if (high > asianHigh && close < asianHigh) { // Sweep Asian High -> SELL
      const risk = (high - close) + 1.0;
      active = { dir: 'SELL', entry: close, sl: high + 1.0, tp: close - (risk * 2.5), risk, idx: i };
    }
  }
}

if (active) {
  const lastC = data[data.length - 1];
  const lastClose = parseFloat(lastC[4]);
  const tradeR = (active.dir === 'BUY' ? (lastClose - active.entry) : (active.entry - lastClose)) / active.risk;
  totalR += tradeR;
  trades.push({ r: tradeR, reason: 'EOF', time: parseFloat(lastC[0]) });
}

const wins = trades.filter(t => t.r > 0).length;
const losses = trades.filter(t => t.r <= 0).length;
const winRate = trades.length > 0 ? (wins / trades.length * 100).toFixed(1) : 0;
const expectancy = trades.length > 0 ? (totalR / trades.length).toFixed(2) : 0;
const grossProfit = trades.filter(t => t.r > 0).reduce((sum, t) => sum + t.r, 0);
const grossLoss = Math.abs(trades.filter(t => t.r <= 0).reduce((sum, t) => sum + t.r, 0));
const pf = grossLoss > 0 ? (grossProfit / grossLoss).toFixed(2) : (grossProfit > 0 ? 'INF' : '0.00');

console.log('\n=================================================================================');
console.log('  🏛️ RAPORT MULTI-SESSION SWEEP (Asian Range + London/NY Kill Zones)');
console.log('=================================================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
console.log(`✅ Câștiguri: ${wins} (${winRate}%) | ❌ Pierderi: ${losses} (${(100-winRate).toFixed(1)}%)`);
console.log(`💰 Randament Net Total: ${totalR.toFixed(2)} R`);
console.log(`📈 Expectanță per Trade: ${expectancy} R`);
console.log(`📊 Profit Factor: ${pf}`);
console.log(`📉 Max Drawdown: -${maxDD.toFixed(2)} R`);
console.log('=================================================================================\n');

if (trades.length > 0) {
  console.log('Ultimele 5 tranzacții:');
  trades.slice(-5).forEach(t => {
    const dateStr = new Date(t.time).toISOString().replace('T', ' ').substring(0, 19);
    console.log(`[${dateStr}] R: ${t.r > 0 ? '+' : ''}${t.r.toFixed(2)} | Motiv: ${t.reason}`);
  });
}
