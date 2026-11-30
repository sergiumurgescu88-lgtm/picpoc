import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, TrendingDown, TrendingUp, AlertTriangle } from 'lucide-react';

interface COTGroup {
  long: number;
  short: number;
  net: number;
  net_change: number;
  pct_long?: number;
  cot_index_26w?: number;
  cot_index_52w?: number;
  cot_index_3y?: number;
  zscore_26w?: number;
  zscore_52w?: number;
}

interface COTReport {
  cftc_code: string;
  market_name: string;
  exchange: string;
  report_date: string;
  table: string;
  managed_money?: COTGroup;
  producer_merchant?: COTGroup;
  small_traders?: COTGroup;
  open_interest: number;
}

interface COTInterpretation {
  label: string;
  labelText: string;
  description: string;
  signal: 'BUY' | 'SELL' | 'NEUTRAL';
}

interface COTData {
  report: COTReport | null;
  interpretation: COTInterpretation | null;
}

interface COTPanelResponse {
  gold: COTData;
  silver: COTData;
  timestamp: number;
}

interface COTPanelProps {
  symbol?: 'gold' | 'silver';
}

export function COTPanel({ symbol = 'gold' }: COTPanelProps) {
  const [data, setData] = useState<COTData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchCOT = useCallback(
    async (isManual = false) => {
      try {
        if (isManual) setRefreshing(true);
        const res = await fetch('/api/market/cot');
        if (!res.ok) throw new Error('Nu s-a putut prelua datele COT.');
        const result = (await res.json()) as COTPanelResponse;
        setData(symbol === 'gold' ? result.gold : result.silver);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Eroare COT');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [symbol]
  );

  useEffect(() => {
    void fetchCOT(false);
    const interval = setInterval(() => void fetchCOT(false), 60 * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchCOT]);

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <RefreshCw className="h-6 w-6 animate-spin text-amber-500" />
        <span className="ml-2 text-sm text-slate-400">Se încarcă datele COT...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-red-900/50 bg-red-950/20 p-4">
        <div className="flex items-center gap-2 text-red-400">
          <AlertTriangle className="h-5 w-5" />
          <span className="text-sm font-medium">Eroare: {error}</span>
        </div>
      </div>
    );
  }

  if (!data || !data.report) {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
        <p className="text-sm text-slate-400">Datele COT nu sunt disponibile momentan.</p>
      </div>
    );
  }

  const { report, interpretation } = data;
  const managedMoney = report.managed_money;

  if (!managedMoney) {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
        <p className="text-sm text-slate-400">Datele Managed Money nu sunt disponibile.</p>
      </div>
    );
  }

  const cotIndex = managedMoney.cot_index_26w || 0;
  const zScore = managedMoney.zscore_26w || 0;

  const getSignalColor = (signal: string) => {
    if (signal === 'BUY') return 'text-green-400 bg-green-950/30 border-green-800';
    if (signal === 'SELL') return 'text-red-400 bg-red-950/30 border-red-800';
    return 'text-slate-400 bg-slate-900/50 border-slate-700';
  };

  const getCOTBarColor = (index: number) => {
    if (index <= 20) return 'bg-red-500';
    if (index <= 40) return 'bg-orange-500';
    if (index <= 60) return 'bg-yellow-500';
    if (index <= 80) return 'bg-lime-500';
    return 'bg-green-500';
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-6">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-slate-100">
            Smart Money Positioning (COT)
          </h3>
          <p className="text-xs text-slate-400">
            {report.market_name} ({report.exchange}) - {report.table}
          </p>
          <p className="text-xs text-slate-500">
            Report Date: {report.report_date}
          </p>
        </div>
        <button
          onClick={() => void fetchCOT(true)}
          disabled={refreshing}
          className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-400 transition hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {interpretation && (
        <div className={`mb-4 rounded-lg border p-3 ${getSignalColor(interpretation.signal)}`}>
          <div className="flex items-center gap-2">
            {interpretation.signal === 'BUY' ? (
              <TrendingUp className="h-5 w-5" />
            ) : interpretation.signal === 'SELL' ? (
              <TrendingDown className="h-5 w-5" />
            ) : (
              <AlertTriangle className="h-5 w-5" />
            )}
            <div>
              <p className="text-sm font-semibold">{interpretation.labelText}</p>
              <p className="text-xs opacity-80">{interpretation.description}</p>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div>
          <h4 className="mb-2 text-sm font-medium text-slate-300">
            Managed Money (Hedge Funds)
          </h4>
          
          <div className="mb-3 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-slate-800/50 p-3">
              <p className="text-xs text-slate-400">Net Position</p>
              <p className={`text-lg font-bold ${managedMoney.net >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {managedMoney.net >= 0 ? '+' : ''}{managedMoney.net.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500">contracts</p>
            </div>
            <div className="rounded-lg bg-slate-800/50 p-3">
              <p className="text-xs text-slate-400">Weekly Change</p>
              <p className={`text-lg font-bold ${managedMoney.net_change >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {managedMoney.net_change >= 0 ? '+' : ''}{managedMoney.net_change.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500">contracts</p>
            </div>
          </div>

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs text-slate-400">COT Index (26w)</span>
              <span className="text-sm font-semibold text-slate-200">{cotIndex.toFixed(1)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${getCOTBarColor(cotIndex)}`}
                style={{ width: `${cotIndex}%` }}
              />
            </div>
            <div className="mt-1 flex justify-between text-xs text-slate-500">
              <span>0 (Extrem Bearish)</span>
              <span>100 (Extrem Bullish)</span>
            </div>
          </div>

          <div className="mb-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400">Z-Score (26w)</span>
              <span className={`text-sm font-semibold ${zScore >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {zScore.toFixed(2)}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {zScore > 2 ? 'Poziție extrem de bullish' : zScore > 1 ? 'Bullish semnificativ' : zScore < -2 ? 'Poziție extrem de bearish' : zScore < -1 ? 'Bearish semnificativ' : 'Normal'}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-slate-800/30 p-2 text-center">
              <p className="text-xs text-slate-400">Long</p>
              <p className="text-sm font-semibold text-green-400">
                {managedMoney.long.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg bg-slate-800/30 p-2 text-center">
              <p className="text-xs text-slate-400">Short</p>
              <p className="text-sm font-semibold text-red-400">
                {managedMoney.short.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg bg-slate-800/30 p-2 text-center">
              <p className="text-xs text-slate-400">% Long</p>
              <p className="text-sm font-semibold text-slate-200">
                {managedMoney.pct_long?.toFixed(1) || 'N/A'}%
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg bg-slate-800/30 p-3">
          <p className="text-xs text-slate-400">Open Interest</p>
          <p className="text-lg font-bold text-slate-200">
            {report.open_interest.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500">contracts</p>
        </div>
      </div>
    </div>
  );
}
