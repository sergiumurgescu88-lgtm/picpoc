import React, { useEffect, useState } from 'react';

interface BacktestData {
  strategySummary: { name: string; description: string; coreLogic: any };
  topStrategies: {
    performance: {
      totalTrades: number; winningTrades: number; losingTrades: number;
      winRate: number; profitFactor: number; totalPnl: number;
      averageWin: number; averageLoss: number; maxConsecutiveWins: number;
      maxConsecutiveLosses: number; avgTradeDuration: string;
    };
    riskMetrics: { maxDrawdown: number; sharpeRatio: number; sortinoRatio: number; calmarRatio: number };
    monthlyBreakdown: { month: string; trades: number; winRate: number; pnl: number }[];
    sessionPerformance: { session: string; trades: number; winRate: number; pnl: number }[];
    whyItWorks: string[];
  }[];
  metadata: { dataPeriod: { start: string; end: string; totalDays: number } };
}

export function BacktestPerformancePanel() {
  const [data, setData] = useState<BacktestData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/backtest-results')
      .then(res => res.json())
      .then(d => { setData(d); setLoading(false); })
      .catch(err => { console.error(err); setLoading(false); });
  }, []);

  if (loading) return <div className="p-8 text-center text-slate-400 animate-pulse">Se încarcă datele backtest...</div>;
  if (!data || !data.topStrategies[0]) return <div className="p-8 text-center text-red-400">Date backtest indisponibile.</div>;

  const strat = data.topStrategies[0];
  const perf = strat.performance;
  const risk = strat.riskMetrics;
  const capital = 10000; // CONT LIVE PROPRIU
  const profitPct = ((perf.totalPnl / 1000) * 100).toFixed(2); // Scalat la risc 1% ($100/trade)

  const fmtMoney = (v: number) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const fmtDate = (d: string) => new Date(d).toLocaleDateString('ro-RO', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-br from-[#0F131A] to-[#161B25] border border-slate-700/50 rounded-xl p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-2xl font-bold text-white flex items-center gap-2">
              <span className="text-amber-500">📊</span> Backtest & Performanță Instituțională
            </h2>
            <p className="text-slate-400 text-sm mt-1">{data.strategySummary.name} · {data.metadata.dataPeriod.totalDays} zile testate</p>
          </div>
          <div className="text-right">
            <div className="text-xs text-slate-500 uppercase tracking-wider">Capital Cont Live Propriu</div>
            <div className="text-2xl font-bold text-white">{fmtMoney(capital)}</div>
            <div className="text-[10px] text-amber-400 font-semibold bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20 mt-1 inline-block">
              Risc 1% ($100) | Lotaj Min 0.04 (Structură 4TP)
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-700/50">
          <div>
            <div className="text-xs text-slate-500">Profit Simulat (Scalat la risc 1%)</div>
            <div className={`text-xl font-bold ${perf.totalPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {perf.totalPnl >= 0 ? '+' : ''}{fmtMoney(perf.totalPnl * 10)} 
            </div>
            <div className={`text-xs ${perf.totalPnl >= 0 ? 'text-emerald-500/70' : 'text-red-500/70'}`}>
              {perf.totalPnl >= 0 ? '+' : ''}{profitPct}% pe {data.metadata.dataPeriod.totalDays} zile
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Perioadă Testată</div>
            <div className="text-sm font-semibold text-slate-200">{fmtDate(data.metadata.dataPeriod.start)}</div>
            <div className="text-sm font-semibold text-slate-200">→ {fmtDate(data.metadata.dataPeriod.end)}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Instrument & Timeframe</div>
            <div className="text-sm font-semibold text-amber-500">XAU/USD · M15</div>
            <div className="text-xs text-slate-400 mt-1">Twelve Data + Binance PAXGUSDT</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Profit Factor', value: perf.profitFactor.toFixed(2), color: 'text-amber-500', sub: 'Target > 3.0 ✅' },
          { label: 'Win Rate', value: `${perf.winRate}%`, color: 'text-emerald-400', sub: `${perf.winningTrades}W / ${perf.losingTrades}L` },
          { label: 'Max Drawdown', value: fmtMoney(risk.maxDrawdown * 10), color: 'text-red-400', sub: 'Scalat la risc 1%' },
          { label: 'Avg Trade Duration', value: perf.avgTradeDuration, color: 'text-blue-400', sub: 'Intraday' }
        ].map((m, i) => (
          <div key={i} className="bg-[#0F131A] border border-slate-700/50 rounded-lg p-4 shadow-lg">
            <div className="text-xs text-slate-500 uppercase tracking-wider mb-1">{m.label}</div>
            <div className={`text-2xl font-bold ${m.color}`}>{m.value}</div>
            <div className="text-xs text-slate-400 mt-1">{m.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-[#0F131A] border border-slate-700/50 rounded-xl p-6 shadow-lg">
          <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
            <span className="text-amber-500">🕒</span> Performanță pe Sesiuni
          </h3>
          <div className="space-y-3">
            {strat.sessionPerformance.sort((a,b) => b.pnl - a.pnl).map((s, i) => (
              <div key={i} className="flex items-center justify-between p-3 bg-slate-800/40 rounded-lg border border-slate-700/30">
                <div className="flex items-center gap-3">
                  <div className={`w-2 h-8 rounded-full ${s.pnl > 150 ? 'bg-emerald-500' : s.pnl > 100 ? 'bg-amber-500' : 'bg-slate-500'}`}></div>
                  <div>
                    <div className="font-semibold text-slate-200 text-sm">{s.session.replace('_', ' ')}</div>
                    <div className="text-xs text-slate-500">{s.trades} trades</div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-emerald-400">{fmtMoney(s.pnl * 10)}</div>
                  <div className="text-xs text-slate-400">{s.winRate}% WR</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#0F131A] border border-slate-700/50 rounded-xl p-6 shadow-lg">
          <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
            <span className="text-amber-500">📅</span> Evoluție Lunară
          </h3>
          <div className="space-y-2 max-h-[320px] overflow-y-auto pr-2 custom-scrollbar">
            {strat.monthlyBreakdown.map((m, i) => (
              <div key={i} className="flex items-center justify-between p-2 border-b border-slate-800 last:border-0">
                <div className="text-sm font-medium text-slate-300 w-20">{m.month}</div>
                <div className="flex-1 mx-4 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full bg-amber-500/60" style={{ width: `${(m.trades / 25) * 100}%` }}></div>
                </div>
                <div className="text-xs text-slate-400 w-12 text-right">{m.trades}T</div>
                <div className="text-xs text-emerald-400 w-16 text-right font-bold">{fmtMoney(m.pnl * 10)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-gradient-to-br from-amber-500/10 to-transparent border border-amber-500/20 rounded-xl p-6 shadow-lg">
        <h3 className="text-lg font-bold text-amber-500 mb-4 flex items-center gap-2">
          <span>💡</span> De ce funcționează această strategie?
        </h3>
        <ul className="space-y-3">
          {strat.whyItWorks.map((reason, i) => (
            <li key={i} className="flex items-start gap-3 text-slate-300 text-sm">
              <span className="text-amber-500 font-bold mt-0.5">✓</span>
              <span>{reason}</span>
            </li>
          ))}
          <li className="flex items-start gap-3 text-slate-300 text-sm">
            <span className="text-amber-500 font-bold mt-0.5">✓</span>
            <span>Lotaj minim 0.04 asigură scalarea corectă a celor 4 niveluri de Take Profit (TP1, TP2, TP3, TP4) cu risc 1% ($100).</span>
          </li>
        </ul>
      </div>
    </div>
  );
}
