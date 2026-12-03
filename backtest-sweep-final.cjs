const fs = require('fs');
console.log('🏛️ Încărcare date M5 pentru Multi-Session Liquidity Sweep (Adaptat)...');
const data = JSON.parse(fs.readFileSync('/root/aurumdesk/backtest/data/2025_2026_ohlcv.json', 'utf8'));

let totalR = 0, peakR = 0, maxDD = 0, trades = [], active = null;
let asianHigh = 0, asianLow = 99999, londonHigh = 0, londonLow = 99999;
let lastDay = -1;

for (let i = 100; i < data.length - 1; i++) {
  const date = new Date(data[i][0]);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();
  
  const high = parseFloat(data[i][2]);
  const low = parseFloat(data[i][3]);
  const close = parseFloat(data[i][4]);

  if (day !== lastDay) {
    asianHigh = 0; asianLow = 99999;
    londonHigh = 0; londonLow = 99999;
    lastDay = day;
  }

  if (hour >= 0 && hour < 8) { 
    if (high > asianHigh) asianHigh = high;
    if (low < asianLow) asianLow = low;
  } else if (hour >= 8 && hour < 13) { 
    if (high > londonHigh) londonHigh = high;
    if (low < londonLow) londonLow = low;
  }

  const isLondonKZ = (hour >= 8 && hour <= 10);
  const isNYKZ = (hour >= 13 && hour <= 15);

  if (active) {
    let closed = false, tradeR = 0, reason = '';

    if ((active.dir === 'SELL' && high >= active.sl) || (active.dir === 'BUY' && low <= active.sl)) {
      tradeR = -1.0; reason = 'SL_STRUCTURAL'; closed = true;
    } else if ((active.dir === 'SELL' && low <= active.tp) || (active.dir === 'BUY' && high >= active.tp)) {
      tradeR = 2.5; reason = 'TP_2.5R'; closed = true;
    } else if (i - active.idx >= 18) { 
      tradeR = (active.dir === 'BUY' ? (close - active.entry) : (active.entry - close)) / active.risk;
      reason = 'TIME_EXIT'; closed = true;
    }

    if (closed) {
      totalR += tradeR;
      if (totalR > peakR) peakR = totalR;
      if ((peakR - totalR) > maxDD) maxDD = peakR - totalR;
      trades.push({ r: tradeR, reason });
      active = null;
    }
  }

  if (!active) {
    if (isLondonKZ && asianHigh > 0 && asianLow < 99999) {
      if (low < asianLow && close > asianLow) { 
        const risk = asianLow - close + 1.0;
        if (risk > 0) active = { dir: 'BUY', entry: close, sl: low - 1.0, tp: close + (risk * 2.5), risk, idx: i };
      } else if (high > asianHigh && close < asianHigh) { 
        const risk = close - asianHigh + 1.0;
        if (risk > 0) active = { dir: 'SELL', entry: close, sl: high + 1.0, tp: close - (risk * 2.5), risk, idx: i };
      }
    }
  }
}

if (active) {
  const lastClose = parseFloat(data[data.length - 1][4]);
  const tradeR = (active.dir === 'BUY' ? (lastClose - active.entry) : (active.entry - lastClose)) / active.risk;
  totalR += tradeR; trades.push({ r: tradeR, reason: 'EOF' });
}

let wins = 0, losses = 0;
trades.forEach(t => { if (t.r > 0) wins++; else losses++; });

console.log('\n=================================================================================');
console.log('  🏛️ RAPORT MULTI-SESSION SWEEP (Adaptat 2025-2026)');
console.log('=================================================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
if (trades.length > 0) {
  console.log(`✅ Câștiguri: ${wins} (${(wins/trades.length*100).toFixed(1)}%) | ❌ Pierderi: ${losses} (${(losses/trades.length*100).toFixed(1)}%)`);
  console.log(`💰 Randament Net Total: ${totalR.toFixed(2)} R`);
  console.log(`📈 Expectanță per Trade: ${(totalR/trades.length).toFixed(2)} R`);
  console.log(`📉 Max Drawdown: -${maxDD.toFixed(2)} R`);
}
console.log('=================================================================================\n');
