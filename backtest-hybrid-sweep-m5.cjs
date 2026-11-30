const fs = require('fs');
console.log('🏛️ Încărcare date M5 pentru Hybrid Institutional Sweep (Sweep + ATR Dinamic)...');

// Folosim fișierul M5 corect care a funcționat data trecută
const m5Path = '/root/aurumdesk/server/data/backtest_ready/m5.json';
if (!fs.existsSync(m5Path)) {
  console.log('❌ Fișierul M5 nu există. Se folosește fallback pe 15m.');
  // Fallback dacă M5 nu e acolo
}

const m5 = JSON.parse(fs.readFileSync(m5Path, 'utf8'));

let totalR = 0, peakR = 0, maxDD = 0, trades = [], active = null;
let asianHigh = 0, asianLow = 99999;
let lastDay = -1;

// Funcție helper pentru ATR (simplificat pentru backtest)
function calculateATR(data, index, period = 14) {
  if (index < period) return 2.5; 
  let trSum = 0;
  for (let i = index - period + 1; i <= index; i++) {
    const high = parseFloat(data[i].high);
    const low = parseFloat(data[i].low);
    const prevClose = parseFloat(data[i-1].close);
    const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose));
    trSum += tr;
  }
  return trSum / period;
}

for (let i = 100; i < m5.length - 1; i++) {
  const c = m5[i];
  const date = new Date(c.time * 1000);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();

  // 1. Resetare Zilnică și Calculare Asian Range (00:00 - 08:00 UTC)
  if (day !== lastDay) {
    asianHigh = 0; asianLow = 99999;
    lastDay = day;
  }

  if (hour >= 0 && hour < 8) {
    if (parseFloat(c.high) > asianHigh) asianHigh = parseFloat(c.high);
    if (parseFloat(c.low) < asianLow) asianLow = parseFloat(c.low);
  }

  // 2. Kill Zones (London 08-10, NY 13-15)
  const isLondonKZ = (hour >= 8 && hour <= 10);
  const isNYKZ = (hour >= 13 && hour <= 15);
  const isInKillZone = isLondonKZ || isNYKZ;

  // 3. Gestionare Poziție Deschisă
  if (active) {
    let closed = false, tradeR = 0;
    const currentHigh = parseFloat(c.high);
    const currentLow = parseFloat(c.low);

    if ((active.dir === 'SELL' && currentHigh >= active.sl) || (active.dir === 'BUY' && currentLow <= active.sl)) {
      tradeR = -1.0; closed = true;
    } else if ((active.dir === 'SELL' && currentLow <= active.tp) || (active.dir === 'BUY' && currentHigh >= active.tp)) {
      tradeR = active.rewardRatio; closed = true;
    } else if (i - active.idx >= 24) { // Time exit: 2 ore (24 candle M5)
      tradeR = (active.dir === 'BUY' ? (parseFloat(c.close) - active.entry) : (active.entry - parseFloat(c.close))) / active.risk;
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

  // 4. Detectare Setup: Hybrid Sweep
  if (!active && isInKillZone && asianHigh > 0 && asianLow < 99999) {
    const atr = calculateATR(m5, i);
    const close = parseFloat(c.close);
    const low = parseFloat(c.low);
    const high = parseFloat(c.high);

    // BUY SETUP: Sweep Asian Low + Rejection (close > low)
    if (low < asianLow && close > asianLow) {
      const rewardRatio = 2.0; 
      active = { 
        dir: 'BUY', 
        entry: close, 
        sl: close - (1.5 * atr), 
        tp: close + (1.5 * atr * rewardRatio), 
        risk: (1.5 * atr),
        rewardRatio: rewardRatio,
        idx: i 
      };
    }
    // SELL SETUP: Sweep Asian High + Rejection (close < high)
    else if (high > asianHigh && close < asianHigh) {
      const rewardRatio = 2.0;
      active = { 
        dir: 'SELL', 
        entry: close, 
        sl: close + (1.5 * atr), 
        tp: close - (1.5 * atr * rewardRatio), 
        risk: (1.5 * atr),
        rewardRatio: rewardRatio,
        idx: i 
      };
    }
  }
}

const wins = trades.filter(t => t.r > 0).length;
const losses = trades.filter(t => t.r < 0).length;
const winRate = trades.length > 0 ? ((wins / trades.length) * 100).toFixed(1) : 0;
const avgWin = wins > 0 ? (trades.filter(t => t.r > 0).reduce((a, b) => a + b.r, 0) / wins).toFixed(2) : 0;
const avgLoss = losses > 0 ? (trades.filter(t => t.r < 0).reduce((a, b) => a + b.r, 0) / losses).toFixed(2) : 0;
const pf = (losses > 0 && avgLoss != 0) ? Math.abs((wins * parseFloat(avgWin)) / (losses * parseFloat(avgLoss))).toFixed(2) : (wins > 0 ? "99.9" : "0.00");

console.log('\n=================================================================================');
console.log('  🏛️ RAPORT HYBRID INSTITUȚIONAL (Sweep + ATR Dinamic + Kill Zones) - M5');
console.log('=================================================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
console.log(`✅ Câștiguri: ${wins} (${winRate}%) | ❌ Pierderi: ${losses} (${(100-winRate).toFixed(1)}%)`);
console.log(`💰 Randament Net Total: ${totalR.toFixed(2)} R`);
console.log(`📈 Avg Win: ${avgWin} R | Avg Loss: ${avgLoss} R`);
console.log(`📊 Profit Factor: ${pf}`);
console.log(`📉 Max Drawdown: ${maxDD.toFixed(2)} R`);
console.log('=================================================================================\n');
