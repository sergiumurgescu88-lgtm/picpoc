const fs = require('fs');
const filePath = '/root/aurumdesk/backtest/data/2025_2026_ohlcv.json';

if (!fs.existsSync(filePath)) { console.log('❌ Fișierul nu există:', filePath); process.exit(1); }
console.log('🔄 Încărcare date 5m: EMA 20/50/200 + ATR + Trailing Stop...');
const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));

function calculateEMA(period) {
  const k = 2 / (period + 1); const ema = []; let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const close = parseFloat(data[i][4]);
    if (i < period - 1) { sum += close; ema.push(null); }
    else if (i === period - 1) { sum += close; ema.push(sum / period); }
    else { ema.push(close * k + ema[i - 1] * (1 - k)); }
  }
  return ema;
}

function calculateATR(period = 14) {
  const atr = [];
  for (let i = 0; i < data.length; i++) {
    if (i < 1) { atr.push(parseFloat(data[i][2]) - parseFloat(data[i][3])); continue; }
    const h = parseFloat(data[i][2]), l = parseFloat(data[i][3]), pc = parseFloat(data[i-1][4]);
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    atr.push(i < period ? (atr[i - 1] * (i - 1) + tr) / i : (atr[i - 1] * (period - 1) + tr) / period);
  }
  return atr;
}

const ema20 = calculateEMA(20), ema50 = calculateEMA(50), ema200 = calculateEMA(200), atr = calculateATR(14);
let trades = [], active = null;

for (let i = 201; i < data.length; i++) {
  const pE20 = ema20[i-1], pE50 = ema50[i-1], cE20 = ema20[i], cE50 = ema50[i];
  const cE200 = ema200[i];
  if (!pE20 || !pE50 || !cE20 || !cE50 || !cE200) continue;

  const close = parseFloat(data[i][4]), high = parseFloat(data[i][2]), low = parseFloat(data[i][3]);
  const currentATR = atr[i] || 3.0;
  const timestamp = new Date(data[i][0]).getUTCHours();
  const isValidSession = timestamp >= 7 && timestamp <= 21;

  if (!active && isValidSession) {
    if (pE20 <= pE50 && cE20 > cE50 && close > cE200) {
      active = { type: 'BUY', entry: close, time: data[i][0], sl: close - (currentATR * 2.0), tp: close + (currentATR * 3.0), trailTrigger: close + (currentATR * 1.5), trailStop: close + (currentATR * 0.5) };
    } else if (pE20 >= pE50 && cE20 < cE50 && close < cE200) {
      active = { type: 'SELL', entry: close, time: data[i][0], sl: close + (currentATR * 2.0), tp: close - (currentATR * 3.0), trailTrigger: close - (currentATR * 1.5), trailStop: close - (currentATR * 0.5) };
    }
  }

  if (active) {
    let exitPrice = close, reason = 'EOF';
    if (active.type === 'BUY') {
      if (high >= active.trailTrigger) active.sl = active.trailStop; // Activează Trailing
      if (low <= active.sl) { exitPrice = active.sl; reason = 'SL/Trail'; }
      else if (high >= active.tp) { exitPrice = active.tp; reason = 'TP'; }
    } else {
      if (low <= active.trailTrigger) active.sl = active.trailStop; // Activează Trailing
      if (high >= active.sl) { exitPrice = active.sl; reason = 'SL/Trail'; }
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
console.log('📊 BACKTEST V3: EMA Cross + Filtru 200 + SL 2.0 ATR + Trailing');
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
