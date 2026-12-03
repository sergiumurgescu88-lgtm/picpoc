const fs = require('fs');
const csvPath = '/root/aurumdesk/backtest/data/2025_2026_indicators.csv';

if (!fs.existsSync(csvPath)) { console.log('❌ CSV lipsă'); process.exit(1); }
console.log('🏟️ ARENA STRATEGII: Rulez 5 strategii simultan pe aceleași date...\n');

const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
const data = [];
for (let i = 1; i < lines.length; i++) {
  const p = lines[i].split(',');
  data.push({
    time: new Date(p[0] + 'Z').getTime(),
    open: parseFloat(p[1]), high: parseFloat(p[2]), low: parseFloat(p[3]), close: parseFloat(p[4]),
    ema21: parseFloat(p[13]) || 0, ema200: parseFloat(p[14]) || 0,
    rsi: parseFloat(p[15]) || 50, atr: parseFloat(p[16]) || 3.0
  });
}

// Helper: Calculate EMA
function calcEMA(data, period) {
  const k = 2 / (period + 1); const ema = []; let sum = 0;
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) { sum += data[i].close; ema.push(null); }
    else if (i === period - 1) { sum += data[i].close; ema.push(sum / period); }
    else { ema.push(data[i].close * k + ema[i - 1] * (1 - k)); }
  }
  return ema;
}
const ema50 = calcEMA(data, 50);

// Helper: SuperTrend (10, 3)
function calcSuperTrend(data, period = 10, mult = 3) {
  const st = []; let trend = 1, upper = 0, lower = 0;
  for (let i = 0; i < data.length; i++) {
    if (i < period) { st.push({ trend: 1, line: 0 }); continue; }
    let trSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const h = data[j].high, l = data[j].low, pc = data[j-1].close;
      trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    const atr = trSum / period;
    const hl2 = (data[i].high + data[i].low) / 2;
    let bUpper = hl2 + (mult * atr), bLower = hl2 - (mult * atr);
    upper = (bUpper < upper || data[i-1].close > upper) ? bUpper : upper;
    lower = (bLower > lower || data[i-1].close < lower) ? bLower : lower;
    trend = (st[i-1].trend === 1) ? (data[i].close < lower ? -1 : 1) : (data[i].close > upper ? 1 : -1);
    st.push({ trend, line: trend === 1 ? lower : upper });
  }
  return st;
}
const st = calcSuperTrend(data, 10, 3);

// Helper: Chandelier Exit (22, 3)
function calcChandelier(data, period = 22, mult = 3) {
  const ch = [];
  for (let i = 0; i < data.length; i++) {
    if (i < period) { ch.push({ long: 0, short: 999999 }); continue; }
    let hh = -Infinity, ll = Infinity, trSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      if (data[j].high > hh) hh = data[j].high;
      if (data[j].low < ll) ll = data[j].low;
      const pc = j > 0 ? data[j-1].close : data[j].close;
      trSum += Math.max(data[j].high - data[j].low, Math.abs(data[j].high - pc), Math.abs(data[j].low - pc));
    }
    const atr = trSum / period;
    ch.push({ long: hh - (mult * atr), short: ll + (mult * atr) });
  }
  return ch;
}
const ch = calcChandelier(data, 22, 3);

// Arena State
const strategies = {
  s1_golden: { name: '1. Golden Cross + Chandelier', trades: [], active: null },
  s2_bb_stack: { name: '2. BB Stack (ST + UTBot + Chan)', trades: [], active: null },
  s3_smc_sweep: { name: '3. SMC Liquidity Sweep (1:3 RR)', trades: [], active: null, asianH: 0, asianL: 999999, lastDay: -1 },
  s4_rsi_rev: { name: '4. RSI Extreme Reversal', trades: [], active: null },
  s5_orb: { name: '5. London ORB Breakout', trades: [], active: null, orbH: 0, orbL: 999999, lastDay: -1, tradedToday: false }
};

for (let i = 50; i < data.length - 1; i++) {
  const c = data[i];
  const date = new Date(c.time);
  const hour = date.getUTCHours();
  const day = date.getUTCDate();

  // --- STRATEGY 1: Golden Cross ---
  const s1 = strategies.s1_golden;
  if (!s1.active && ema50[i] && ema50[i-1] && c.ema200) {
    if (ema50[i-1] <= c.ema200 && ema50[i] > c.ema200) {
      s1.active = { type: 'BUY', entry: c.close, time: c.time, idx: i };
    }
  }
  if (s1.active) {
    let exit = c.close, reason = 'EOF';
    if (ema50[i] < c.ema200) { exit = c.close; reason = 'CROSS_DOWN'; }
    else if (c.close < ch[i].long) { exit = ch[i].long; reason = 'CHANDELIER'; }
    if (reason !== 'EOF' || i === data.length - 2) {
      s1.trades.push({ ...s1.active, exit, pnl: exit - s1.active.entry, reason });
      s1.active = null;
    }
  }

  // --- STRATEGY 2: BB Stack ---
  const s2 = strategies.s2_bb_stack;
  const ub = (c.high + c.low)/2 + (2 * c.atr); // UTBot Key=2 approx
  const lb = (c.high + c.low)/2 - (2 * c.atr);
  const utbotSignal = st[i].trend === 1 && c.close > lb ? 'BUY' : (st[i].trend === -1 && c.close < ub ? 'SELL' : null);

  if (!s2.active && utbotSignal) {
    s2.active = { type: utbotSignal, entry: c.close, time: c.time, idx: i };
  }
  if (s2.active) {
    let exit = c.close, reason = 'EOF';
    if (s2.active.type === 'BUY' && c.close < ch[i].long) { exit = ch[i].long; reason = 'CHANDELIER'; }
    else if (s2.active.type === 'SELL' && c.close > ch[i].short) { exit = ch[i].short; reason = 'CHANDELIER'; }
    else if (st[i].trend === -1 && s2.active.type === 'BUY') { exit = c.close; reason = 'ST_FLIP'; }
    else if (st[i].trend === 1 && s2.active.type === 'SELL') { exit = c.close; reason = 'ST_FLIP'; }
    
    if (reason !== 'EOF' || i === data.length - 2) {
      const pnl = s2.active.type === 'BUY' ? (exit - s2.active.entry) : (s2.active.entry - exit);
      s2.trades.push({ ...s2.active, exit, pnl, reason });
      s2.active = null;
    }
  }

  // --- STRATEGY 3: SMC Sweep ---
  const s3 = strategies.s3_smc_sweep;
  if (day !== s3.lastDay) { s3.asianH = 0; s3.asianL = 999999; s3.lastDay = day; }
  if (hour >= 0 && hour < 7) {
    if (c.high > s3.asianH) s3.asianH = c.high;
    if (c.low < s3.asianL) s3.asianL = c.low;
  }
  if (!s3.active && hour >= 7 && hour < 12 && s3.asianH > 0) {
    if (c.low < s3.asianL && c.close > s3.asianL && c.close > c.ema21) {
      s3.active = { type: 'BUY', entry: c.close, time: c.time, sl: c.low - (c.atr * 0.5), tp: c.close + (c.atr * 3.0), idx: i };
    } else if (c.high > s3.asianH && c.close < s3.asianH && c.close < c.ema21) {
      s3.active = { type: 'SELL', entry: c.close, time: c.time, sl: c.high + (c.atr * 0.5), tp: c.close - (c.atr * 3.0), idx: i };
    }
  }
  if (s3.active) {
    let exit = c.close, reason = 'EOF';
    if (s3.active.type === 'BUY') {
      if (c.low <= s3.active.sl) { exit = s3.active.sl; reason = 'SL'; }
      else if (c.high >= s3.active.tp) { exit = s3.active.tp; reason = 'TP'; }
    } else {
      if (c.high >= s3.active.sl) { exit = s3.active.sl; reason = 'SL'; }
      else if (c.low <= s3.active.tp) { exit = s3.active.tp; reason = 'TP'; }
    }
    if (reason !== 'EOF' || i === data.length - 2) {
      const pnl = s3.active.type === 'BUY' ? (exit - s3.active.entry) : (s3.active.entry - exit);
      s3.trades.push({ ...s3.active, exit, pnl, reason });
      s3.active = null;
    }
  }

  // --- STRATEGY 4: RSI Reversal ---
  const s4 = strategies.s4_rsi_rev;
  if (!s4.active && c.close > c.ema200 && c.rsi > 35 && c.rsi < 50) {
    let wasOs = false;
    for (let j = Math.max(0, i - 15); j < i; j++) { if (data[j].rsi < 30) { wasOs = true; break; } }
    if (wasOs) s4.active = { type: 'BUY', entry: c.close, time: c.time, sl: c.close - (c.atr * 1.5), tp: c.close + (c.atr * 3.0), idx: i };
  } else if (!s4.active && c.close < c.ema200 && c.rsi < 65 && c.rsi > 50) {
    let wasOb = false;
    for (let j = Math.max(0, i - 15); j < i; j++) { if (data[j].rsi > 70) { wasOb = true; break; } }
    if (wasOb) s4.active = { type: 'SELL', entry: c.close, time: c.time, sl: c.close + (c.atr * 1.5), tp: c.close - (c.atr * 3.0), idx: i };
  }
  if (s4.active) {
    let exit = c.close, reason = 'EOF';
    if (s4.active.type === 'BUY') {
      if (c.low <= s4.active.sl) { exit = s4.active.sl; reason = 'SL'; }
      else if (c.high >= s4.active.tp) { exit = s4.active.tp; reason = 'TP'; }
    } else {
      if (c.high >= s4.active.sl) { exit = s4.active.sl; reason = 'SL'; }
      else if (c.low <= s4.active.tp) { exit = s4.active.tp; reason = 'TP'; }
    }
    if (reason !== 'EOF' || i === data.length - 2) {
      const pnl = s4.active.type === 'BUY' ? (exit - s4.active.entry) : (s4.active.entry - exit);
      s4.trades.push({ ...s4.active, exit, pnl, reason });
      s4.active = null;
    }
  }

  // --- STRATEGY 5: London ORB ---
  const s5 = strategies.s5_orb;
  if (day !== s5.lastDay) { s5.orbH = 0; s5.orbL = 999999; s5.lastDay = day; s5.tradedToday = false; }
  if (hour === 7) {
    if (c.high > s5.orbH) s5.orbH = c.high;
    if (c.low < s5.orbL) s5.orbL = c.low;
  }
  if (!s5.tradedToday && !s5.active && hour >= 8 && hour < 11 && s5.orbH > 0) {
    if (c.close > s5.orbH && c.close > c.ema21) {
      s5.active = { type: 'BUY', entry: c.close, time: c.time, sl: c.close - (c.atr * 1.5), tp: c.close + (c.atr * 3.0), idx: i };
      s5.tradedToday = true;
    } else if (c.close < s5.orbL && c.close < c.ema21) {
      s5.active = { type: 'SELL', entry: c.close, time: c.time, sl: c.close + (c.atr * 1.5), tp: c.close - (c.atr * 3.0), idx: i };
      s5.tradedToday = true;
    }
  }
  if (s5.active) {
    let exit = c.close, reason = 'EOF';
    if (s5.active.type === 'BUY') {
      if (c.low <= s5.active.sl) { exit = s5.active.sl; reason = 'SL'; }
      else if (c.high >= s5.active.tp) { exit = s5.active.tp; reason = 'TP'; }
    } else {
      if (c.high >= s5.active.sl) { exit = s5.active.sl; reason = 'SL'; }
      else if (c.low <= s5.active.tp) { exit = s5.active.tp; reason = 'TP'; }
    }
    if (reason !== 'EOF' || i === data.length - 2) {
      const pnl = s5.active.type === 'BUY' ? (exit - s5.active.entry) : (s5.active.entry - exit);
      s5.trades.push({ ...s5.active, exit, pnl, reason });
      s5.active = null;
    }
  }
}

// Finalize open trades
for (const key in strategies) {
  const s = strategies[key];
  if (s.active) {
    const lastC = data[data.length - 1];
    const pnl = s.active.type === 'BUY' ? (lastC.close - s.active.entry) : (s.active.entry - lastC.close);
    s.trades.push({ ...s.active, exit: lastC.close, pnl, reason: 'EOF' });
    s.active = null;
  }
}

// Print Arena Results
console.log('=================================================================================');
console.log(' 🏟️ REZULTATE ARENA: 5 Strategii Testate Simultan (Dec 2025 - Iul 2026)');
console.log('=================================================================================');
console.log(`| #  | Strategie                      | Trades | Win%  | PnL Total | Avg Win | Avg Loss | Profit Fact |`);
console.log(`|----|--------------------------------|--------|-------|-----------|---------|----------|-------------|`);

const results = [];
for (const key in strategies) {
  const s = strategies[key];
  const wins = s.trades.filter(t => t.pnl > 0).length;
  const losses = s.trades.filter(t => t.pnl <= 0).length;
  const total = s.trades.length;
  const winRate = total > 0 ? ((wins / total) * 100).toFixed(1) : '0.0';
  const totalPnl = s.trades.reduce((sum, t) => sum + t.pnl, 0);
  const avgWin = wins > 0 ? (s.trades.filter(t => t.pnl > 0).reduce((sum, t) => sum + t.pnl, 0) / wins) : 0;
  const avgLoss = losses > 0 ? Math.abs(s.trades.filter(t => t.pnl <= 0).reduce((sum, t) => sum + t.pnl, 0) / losses) : 0;
  const pf = avgLoss > 0 ? ((avgWin * wins) / (avgLoss * losses)).toFixed(2) : (totalPnl > 0 ? 'INF' : '0.00');
  
  results.push({ name: s.name, total, winRate, totalPnl: totalPnl.toFixed(2), avgWin: avgWin.toFixed(2), avgLoss: avgLoss.toFixed(2), pf, key });
}

results.sort((a, b) => parseFloat(b.pf) - parseFloat(a.pf));

results.forEach((r, idx) => {
  console.log(`| ${idx + 1}  | ${r.name.padEnd(30)} | ${r.total.toString().padEnd(6)} | ${r.winRate.padEnd(5)} | ${r.totalPnl.toString().padStart(9)} | ${r.avgWin.toString().padStart(7)} | ${r.avgLoss.toString().padStart(8)} | ${r.pf.toString().padStart(11)} |`);
});
console.log('=================================================================================\n');

console.log('🏆 CÂȘTIGĂTORUL ABSOLUT: ' + results[0].name);
console.log('💡 Sfat: Dacă vrei să optimizăm câștigătorul (ex: ajustare RR, adăugare filtru volum), spune-mi și îl izolăm pentru fine-tuning!');
