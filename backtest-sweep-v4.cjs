const fs = require('fs');
const filePath = '/root/aurumdesk/backtest/data/2025_2026_ohlcv.json';

if (!fs.existsSync(filePath)) { console.log('❌ Fișierul nu există:', filePath); process.exit(1); }
console.log('🔄 Încărcare date 5m pentru Liquidity Sweep (Asian Range)...');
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
let asianHigh = 0, asianLow = 999999, lastDay = -1;

for (let i = 20; i < data.length; i++) {
  const timestamp = new Date(parseFloat(data[i][0]));
  const hour = timestamp.getUTCHours();
  const day = timestamp.getUTCDate();
  
  if (day !== lastDay) { asianHigh = 0; asianLow = 999999; lastDay = day; }
  
  // 1. Construiește range-ul asiatic (00:00 - 06:00 UTC)
  if (hour >= 0 && hour <= 6) {
    const h = parseFloat(data[i][2]), l = parseFloat(data[i][3]);
    if (h > asianHigh) asianHigh = h;
    if (l < asianLow) asianLow = l;
  }
  
  const close = parseFloat(data[i][4]), high = parseFloat(data[i][2]), low = parseFloat(data[i][3]);
  const currentATR = getATR(i, 14);

  // 2. Logică de intrare: Sweep în sesiunea London/NY (07:00 - 16:00 UTC)
  if (hour >= 7 && hour <= 16 && !active) {
    // Bullish Sweep: prețul sparge minimul asiatic, dar se închide înapoi în range
    if (low < asianLow && close > asianLow) {
      active = { type: 'BUY', entry: close, time: data[i][0], sl: low - (currentATR * 0.5), tp: close + (currentATR * 2.0) };
    }
    // Bearish Sweep: prețul sparge maximul asiatic, dar se închide înapoi în range
    else if (high > asianHigh && close < asianHigh) {
      active = { type: 'SELL', entry: close, time: data[i][0], sl: high + (currentATR * 0.5), tp: close - (currentATR * 2.0) };
    }
  }

  // 3. Gestionare poziție activă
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
      trades.push({ ...active, exit: exitPrice, pnl: active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice), reason });
      active = null;
    }
  }
}

if (active) {
  const lastClose = parseFloat(data[data.length - 1][4]);
  trades.push({ ...active, exit: lastClose, pnl: active.type === 'BUY' ? (lastClose - active.entry) : (active.entry - lastClose), reason: 'EOF' });
}

let wins = 0, losses = 0, totalPnl = 0;
trades.forEach(t => { if (t.pnl > 0) wins++; else losses++; totalPnl += t.pnl; });

console.log('\n=============================================================');
console.log('📊 BACKTEST V4: Liquidity Sweep (Asian Range) + ATR 1:2 RR');
console.log('=============================================================');
console.log(`🎯 Total Tranzacții: ${trades.length}`);
if (trades.length > 0) {
  console.log(`✅ Câștiguri: ${wins} (${(wins/trades.length*100).toFixed(1)}%) | ❌ Pierderi: ${losses} (${(losses/trades.length*100).toFixed(1)}%)`);
  console.log(`💰 PnL Total: ${totalPnl.toFixed(2)} USD`);
  const avgWin = wins > 0 ? trades.filter(t=>t.pnl>0).reduce((a,b)=>a+b.pnl,0)/wins : 0;
  const avgLoss = losses > 0 ? Math.abs(trades.filter(t=>t.pnl<0).reduce((a,b)=>a+b.pnl,0)/losses) : 0;
  console.log(`📈 Avg Win: ${avgWin.toFixed(2)} USD | 📉 Avg Loss: ${avgLoss.toFixed(2)} USD`);
  console.log(`📊 Profit Factor: ${avgLoss > 0 ? ((avgWin * wins) / (avgLoss * losses)).toFixed(2) : 'N/A'}`);
}
console.log('=============================================================\n');
if (trades.length > 0) {
  console.log('Ultimele 3 tranzacții:');
  trades.slice(-3).forEach(t => console.log(`[${new Date(t.time).toISOString().replace('T',' ').substring(0,19)}] ${t.type.padEnd(4)} | Entry: ${t.entry.toFixed(2)} | Exit: ${t.exit.toFixed(2)} | PnL: ${t.pnl.toFixed(2)} | ${t.reason}`));
}
