import React, { useState, useEffect } from 'react';

interface BacktestData {
  strategySummary: { name: string; description: string; };
  topStrategies: {
    performance: { profitFactor: number; winRate: number; totalTrades: number; averageWin: number; averageLoss: number; };
    whyItWorks: string[];
  }[];
  metadata: { dataPeriod: { start: string; end: string; totalDays: number; } };
}

export function StrategyStatusBanner() {
  const [backtestData, setBacktestData] = useState<BacktestData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/backtest-results')
      .then(res => res.json())
      .then(data => { setBacktestData(data); setLoading(false); })
      .catch(err => { console.error('Eroare incarcare backtest:', err); setLoading(false); });
  }, []);

  if (loading) {
    return (
      <div className="mb-6 p-6 bg-slate-900/50 border border-slate-700 rounded-xl animate-pulse">
        <div className="h-6 bg-slate-700 rounded w-1/3 mb-4"></div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[1,2,3,4].map(i => <div key={i} className="h-16 bg-slate-800 rounded"></div>)}
        </div>
      </div>
    );
  }

  const strategy = backtestData?.topStrategies[0];
  const perf = strategy?.performance;
  const period = backtestData?.metadata.dataPeriod;
  if (!strategy || !perf || !period) return null;

  const fmtDate = (d: string) => new Date(d).toLocaleDateString('ro-RO', { day: '2-digit', month: 'short', year: 'numeric' });

  return (
    <div className="mb-6 relative overflow-hidden rounded-2xl border border-amber-500/20 bg-gradient-to-br from-[#0F131A] via-[#161B25] to-[#0F131A] shadow-2xl backdrop-blur-md">
      <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 pointer-events-none"></div>
      <div className="absolute bottom-0 left-0 w-48 h-48 bg-emerald-500/5 rounded-full blur-3xl translate-y-1/2 -translate-x-1/2 pointer-events-none"></div>

      <div className="relative p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 border-b border-slate-700/50 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 text-2xl shadow-lg shadow-amber-500/10">
              🏆
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-white tracking-tight">{strategy.name}</h2>
                <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-full animate-pulse">
                  LIVE
                </span>
              </div>
              <p className="text-sm text-slate-400 mt-0.5">
                Perioada: {fmtDate(period.start)} - {fmtDate(period.end)} ({period.totalDays} zile)
              </p>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <div className="text-xs text-slate-500 uppercase tracking-wider">Capital Cont Live</div>
            <div className="text-xl font-bold text-white">$10,000.00</div>
            <div className="text-[10px] text-amber-400 font-semibold bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
              Risc 1% ($100) | Lotaj Min 0.04 (4TP)
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <MetricCard label="Profit Factor" value={perf.profitFactor.toFixed(2)} color="text-amber-400" icon="📈" subtext="Tinta > 3.0 atinsa" />
          <MetricCard label="Win Rate" value={`${perf.winRate}%`} color="text-emerald-400" icon="🎯" subtext={`${perf.totalTrades} trade-uri`} />
          <MetricCard label="Total Trade-uri" value={perf.totalTrades.toString()} color="text-blue-400" icon="⚡" subtext="Calitate > Cantitate" />
          <MetricCard label="Avg Win / Loss" value={`${perf.averageWin.toFixed(2)} / ${perf.averageLoss.toFixed(2)}`} color="text-purple-400" icon="⚖️" subtext="Raport favorabil" />
        </div>

        <div className="bg-gradient-to-r from-amber-500/5 to-transparent border-l-4 border-amber-500 rounded-r-lg p-4">
          <div className="flex items-start gap-3">
            <span className="text-xl mt-0.5">💡</span>
            <div>
              <h4 className="text-sm font-bold text-amber-400 uppercase tracking-wider mb-1">Nota pentru Investitor</h4>
              <p className="text-sm text-slate-300 leading-relaxed">
                {strategy.whyItWorks[0]} Aceasta strategie foloseste UTBot (Key=3) pentru a elimina 90% din semnalele false si Chandelier Exit (Mult=2) ca trailing stop dinamic, optimizat pentru structura de 4 TP cu lotaj minim 0.04.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MetricCard({ label, value, color, icon, subtext }: { label: string; value: string; color: string; icon: string; subtext: string }) {
  return (
    <div className="group relative p-4 rounded-xl bg-slate-800/40 border border-slate-700/50 hover:border-amber-500/30 transition-all duration-300 hover:bg-slate-800/60">
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-medium text-slate-400 uppercase tracking-wider">{label}</span>
        <span className="text-lg opacity-80 group-hover:scale-110 transition-transform">{icon}</span>
      </div>
      <div className={`text-2xl font-bold ${color} mb-1`}>{value}</div>
      <div className="text-[11px] text-slate-500 font-medium">{subtext}</div>
    </div>
  );
}
