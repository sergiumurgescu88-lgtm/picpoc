const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🎯 Strategie: M15 Trend (EMA200) + M5 RSI Extreme Reversal...');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    close: parseFloat(p[4]),
    ema200: parseFloat(p[14]) || 0,
    rsi: parseFloat(p[15]) || 50,
    atr: parseFloat(p[16]) || 3.0
  });
}
console.log(`✅ Încărcate ${data.length} lumânări`);

let trades = [], active = null, lastDay = -1, tradedToday = 0;
let rsiWasExtreme = null; // 'OVERSOLD' sau 'OVERBOUGHT'

for (let i = 50; i < data.length - 1; i++) {
  const c = data[i];
  const date = new Date(c.time);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();

  if (day !== lastDay) { lastDay = day; tradedToday = 0; }

  const inSession = (hour >= 7 && hour < 12) || (hour >= 13 && hour < 18);
  const bullishTrend = c.close > c.ema200;
  const bearishTrend = c.close < c.ema200;

  // Detectare extreme RSI
  if (c.rsi < 30) rsiWasExtreme = 'OVERSOLD';
  else if (c.rsi > 70) rsiWasExtreme = 'OVERBOUGHT';
  else if (c.rsi > 40 && c.rsi < 60) rsiWasExtreme = null; // Reset în zona neutră

  // Gestionare poziție activă
  if (active) {
    let exitPrice = c.close, reason = 'EOF';
    if (active.type === 'BUY') {
      if (c.close <= active.sl) { exitPrice = active.sl; reason = 'SL'; }
      else if (c.close >= active.tp) { exitPrice = active.tp; reason = 'TP'; }
    } else {
      if (c.close >= active.sl) { exitPrice = active.sl; reason = 'SL'; }
      else if (c.close <= active.tp) { exitPrice = active.tp; reason = 'TP'; }
    }
    
    // Time exit: 6 ore (72 lumânări M5)
    if (i - active.idx >= 72 && reason === 'EOF') {
      exitPrice = c.close; reason = 'TIME_EXIT';
    }

    if (reason !== 'EOF') {
      trades.push({ ...active, exit: exitPrice, pnl: active.type === 'BUY' ? (exitPrice - active.entry) : (active.entry - exitPrice), reason, time: active.time });
      active = null;
      tradedToday++;
    }
    continue;
  }

  // Setup: RSI revenit din extremă + trend M15 + sesiune activă + max 2 trades/zi
  if (inSession && tradedToday < 2 && !rsiWasExtreme) {
    // BUY: RSI a fost < 30, acum e > 30, trend bullish
    if (c.rsi > 30 && c.rsi < 50 && bullishTrend) {
      // Verificăm dacă RSI a fost recent în oversold (ultimele 20 lumânări)
      let wasOversold = false;
      for (let j = Math.max(0, i - 20); j < i; j++) {
        if (data[j].rsi < 30) { wasOversold = true; break; }
      }
      if (wasOversold) {
        active = { type: 'BUY', entry: c.close, time: c.time, sl: c.close - (c.atr * 1.5), tp: c.close + (c.atr * 3.0), idx: i };
      }
    }
    // SELL: RSI a fost > 70, acum e < 70, trend bearish
    else if (c.rsi < 70 && c.rsi > 50 && bearishTrend) {
      let wasOverbought = false;
      for (let j = Math.max(0, i - 20); j < i; j++) {
        if (data[j].rsi > 70) { wasOverbought = true; break; }
      }
      if (wasOverbought) {
        active = { type: 'SELL', entry: c.close, time: c.time, sl: c.close + (c.atr * 1.5), tp: c.close - (c.atr * 3.0), idx: i };
      }
    }
  }
}

if (active) {
  const lastC = data[data.length - 1];
  trades.push({ ...active, exit: lastC.close, pnl: active.type === 'BUY' ? (lastC.close - active.entry) : (active.entry - lastC.close), reason: 'EOF', time: active.time });
}

let wins = 0, losses = 0, totalPnl = 0;
trades.forEach(t => { if (t.pnl > 0) wins++; else losses++; totalPnl += t.pnl; });

console.log('\n=================================================================================');
console.log('  🎯 RSI REVERSAL: M15 Trend (EMA200) + M5 RSI Extreme + Mean Reversion');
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
