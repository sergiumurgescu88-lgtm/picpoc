const fs = require('fs');

// Folosim fișierul pe care l-am descărcat cu succes anterior
const filePath = '/root/aurumdesk/backtest/data/2025_2026_ohlcv.json';

if (!fs.existsSync(filePath)) {
  console.log('❌ Datele nu sunt găsite. Rulează mai întâi descărcarea datelor.');
  process.exit(1);
}

console.log('🏛️ Încărcare date pentru Backtest: 1 SL + 4 TP-uri (Scale-Out)...');
const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

let totalR = 0, peakR = 0, maxDD = 0, trades = [], active = null;
let asianHigh = 0, asianLow = 99999, lastDay = -1;

function getATR(index, period = 14) {
  if (index < period) return 2.5;
  let trSum = 0;
  for (let i = index - period + 1; i <= index; i++) {
    const h = parseFloat(data[i].high), l = parseFloat(data[i].low), pc = parseFloat(data[i-1].close);
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return trSum / period;
}

for (let i = 100; i < data.length - 1; i++) {
  const c = data[i];
  const date = new Date(c.time * 1000);
  const hour = date.getUTCHours(), day = date.getUTCDate();

  if (day !== lastDay) { asianHigh = 0; asianLow = 99999; lastDay = day; }
  if (hour >= 0 && hour < 8) {
    if (parseFloat(c.high) > asianHigh) asianHigh = parseFloat(c.high);
    if (parseFloat(c.low) < asianLow) asianLow = parseFloat(c.low);
  }

  const inKZ = (hour >= 8 && hour <= 10) || (hour >= 13 && hour <= 15);

  // Gestionare Poziție cu 4 TP-uri
  if (active) {
    let closed = false, tradeR = 0;
    const h = parseFloat(c.high), l = parseFloat(c.low);

    // 1. Verificare SL
    if ((active.dir === 'SELL' && h >= active.sl) || (active.dir === 'BUY' && l <= active.sl)) {
      tradeR = -1.0; closed = true;
    } 
    // 2. Verificare TP4 (Ultimul target, închide tot ce a mai rămas)
    else if ((active.dir === 'SELL' && l <= active.tp4) || (active.dir === 'BUY' && h >= active.tp4)) {
      tradeR = 1.75; closed = true; // 0.25 + 0.375 + 0.5 + 0.625 = 1.75R maxim
    }
    // 3. Time Exit (dacă nu lovește nici SL, nici TP4 în 24 de perioade)
    else if (i - active.idx >= 24) {
      const close = parseFloat(c.close);
      const profit = (active.dir === 'BUY') ? (close - active.entry) : (active.entry - close);
      tradeR = Math.max(-1.0, profit / active.riskAmount); // Cap la -1R
      closed = true;
    }

    if (closed) {
      totalR += tradeR;
      if (totalR > peakR) peakR = totalR;
      if ((peakR - totalR) > maxDD) maxDD = peakR - totalR;
      trades.push({ r: tradeR });
      active = null;
    }
  }

  // Detectare Setup: Sweep + Rejection
  if (!active && inKZ && asianHigh > 0 && asianLow < 99999) {
    const atr = getATR(i);
    const close = parseFloat(c.close), low = parseFloat(c.low), high = parseFloat(c.high);
    const riskAmount = 1.5 * atr; // SL = 1.5 ATR

    // BUY: Sweep Asian Low
    if (low < asianLow && close > asianLow) {
      active = { dir: 'BUY', entry: close, sl: close - riskAmount, tp4: close + (riskAmount * 2.5), riskAmount, idx: i };
    }
    // SELL: Sweep Asian High
    else if (high > asianHigh && close < asianHigh) {
      active = { dir: 'SELL', entry: close, sl: close + riskAmount, tp4: close - (riskAmount * 2.5), riskAmount, idx: i };
    }
  }
}

const wins = trades.filter(t => t.r > 0).length;
const losses = trades.filter(t => t.r <= 0).length;
const winRate = trades.length > 0 ? ((wins / trades.length) * 100).toFixed(1) : 0;
const avgWin = wins > 0 ? (trades.filter(t => t.r > 0).reduce((a, b) => a + b.r, 0) / wins).toFixed(2) : 0;
const avgLoss = losses > 0 ? Math.abs(trades.filter(t => t.r < 0).reduce((a, b) => a + b.r, 0) / losses).toFixed(2) : 0;
const pf = (losses > 0 && avgLoss != 0) ? (wins * parseFloat(avgWin) / (losses * parseFloat(avgLoss))).toFixed(2) : (wins > 0 ? "99.9" : "0.00");

console.log('\n=================================================================================');
console.log('  🏛️ RAPORT FINAL: 1 SL + 4 TP-uri (Scale-Out Instituțional)');
console.log('=================================================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
console.log(`✅ Câștiguri: ${wins} (${winRate}%) | ❌ Pierderi: ${losses} (${(100-winRate).toFixed(1)}%)`);
console.log(`💰 Randament Net Total: ${totalR.toFixed(2)} R`);
console.log(`📈 Avg Win: ${avgWin} R | Avg Loss: -${avgLoss} R`);
console.log(`📊 Profit Factor: ${pf}`);
console.log(`📉 Max Drawdown: ${maxDD.toFixed(2)} R`);
console.log('=================================================================================\n');
