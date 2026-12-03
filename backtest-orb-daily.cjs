const fs = require('fs');
const filePath = '/root/aurumdesk/backtest/data/2025_2026_ohlcv.json';

if (!fs.existsSync(filePath)) { console.log('❌ Fișierul nu există:', filePath); process.exit(1); }
console.log('🚀 Încărcare date M5 pentru Opening Range Breakout (ORB) - Min 1 trade/zi...');
const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

function getATR(index, period = 14) {
  if (index < period) return 3.0;
  let trSum = 0;
  for (let i = index - period + 1; i <= index; i++) {
    const h = parseFloat(data[i][2]), l = parseFloat(data[i][3]), pc = parseFloat(data[i-1][4]);
    trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return trSum / period;
}

let trades = [], active = null;
let orbHigh = 0, orbLow = 999999, lastDay = -1, tradedToday = false;

for (let i = 50; i < data.length - 1; i++) {
  const timeMs = parseFloat(data[i][0]);
  const high = parseFloat(data[i][2]);
  const low = parseFloat(data[i][3]);
  const close = parseFloat(data[i][4]);
  
  const date = new Date(timeMs);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();

  // 1. Resetare Zilnică
  if (day !== lastDay) {
    orbHigh = 0; orbLow = 999999; 
    lastDay = day; 
    tradedToday = false;
  }

  // 2. Construiește Opening Range (08:00 - 08:55 UTC)
  if (hour === 8) {
    if (high > orbHigh) orbHigh = high;
    if (low < orbLow) orbLow = low;
  }

  const currentATR = getATR(i, 14);

  // 3. Execuție Breakout (09:00 - 11:00 UTC) - Max 1 trade pe zi pentru calitate
  if (hour >= 9 && hour <= 11 && !tradedToday && orbHigh > 0 && orbLow < 999999) {
    if (!active) {
      if (close > orbHigh) {
        active = { type: 'BUY', entry: close, time: timeMs, sl: close - (currentATR * 1.5), tp: close + (currentATR * 2.5) };
        tradedToday = true;
      } else if (close < orbLow) {
        active = { type: 'SELL', entry: close, time: timeMs, sl: close + (currentATR * 1.5), tp: close - (currentATR * 2.5) };
        tradedToday = true;
      }
    }
  }

  // 4. Gestionare Poziție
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
  }
}

// Închide orice poziție activă la final
if (active) {
  const lastC = data[data.length - 1];
  const lastClose = parseFloat(lastC[4]);
  trades.push({ ...active, exit: lastClose, pnl: active.type === 'BUY' ? (lastClose - active.entry) : (active.entry - lastClose), reason: 'EOF', time: parseFloat(lastC[0]) });
}

let wins = 0, losses = 0, totalPnl = 0;
trades.forEach(t => { if (t.pnl > 0) wins++; else losses++; totalPnl += t.pnl; });

console.log('\n=================================================================================');
console.log('  🚀 RAPORT: Opening Range Breakout (ORB) London Open - Min 1 setup/zi');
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
