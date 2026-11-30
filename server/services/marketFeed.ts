import { CONFIG, Timeframe } from '../config/env.js';
import { Candle, MarketTick, TradingSession } from '../types/trading.js';
import WebSocket from 'ws';

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  M5: 5 * 60, M15: 15 * 60, H1: 60 * 60, H4: 4 * 60 * 60, D1: 24 * 60 * 60,
};

const TD_INTERVALS: Record<Timeframe, string> = {
  M5: '5min', M15: '15min', H1: '1h', H4: '4h', D1: '1day',
};

const BINANCE_INTERVALS: Record<Timeframe, string> = {
  M5: '5m', M15: '15m', H1: '1h', H4: '4h', D1: '1d',
};

function round2(n: number): number { return Math.round(n * 100) / 100; }

export function detectTradingSession(date = new Date()): TradingSession {
  const utcHour = date.getUTCHours();
  if (utcHour >= 12 && utcHour < 16) return 'OVERLAP_LDN_NY';
  if (utcHour >= 7 && utcHour < 12) return 'LONDON';
  if (utcHour >= 16 && utcHour < 21) return 'NEW_YORK';
  return 'ASIA';
}

function isWeekend(date = new Date()): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

export class MarketFeedService {
  private candlesByTf = new Map<Timeframe, Candle[]>();
  private currentTick: MarketTick;
  private anchorOpen24h = 3650.0;
  private high24h = 3660.0;
  private low24h = 3640.0;
  private lastExternalSync = 0;
  private dataSource: 'LIVE_FEED' | 'ADAPTIVE_STREAM' = 'ADAPTIVE_STREAM';
  private sourceDetail = 'Initializare...';
  private apiKey = process.env.TWELVEDATA_API_KEY || '';
  private binanceWs: WebSocket | null = null;
  private lastBinancePrice = 3650.0;
  private binanceWsReceived = false;
  private lastBinanceMessageAt = 0;
  private lastUpdatedTfs = new Set<Timeframe>();

  constructor() {
    this.currentTick = {
      symbol: CONFIG.SYMBOL, bid: 3654.50, ask: 3654.74, mid: 3654.62, spread: 0.24,
      marketOpen: 3650.0, openDelta: 4.62, openDeltaPct: 0.12, change24h: 4.62, change24hPct: 0.12,
      high24h: this.high24h, low24h: this.low24h, session: detectTradingSession(),
      source: this.dataSource, sourceDetail: this.sourceDetail, timestamp: Date.now(),
    };
  }

  public async initialize(): Promise<void> {
    await this.syncExternalMarketData();
    this.connectBinanceWebSocket();
  }

  public getCandles(timeframe: Timeframe): Candle[] { return this.candlesByTf.get(timeframe) ?? []; }
  public getTick(): MarketTick { return this.currentTick; }

  private connectBinanceWebSocket(): void {
    if (this.binanceWs) {
      this.binanceWs.close();
    }

    const streams = ['paxgusdt@kline_5m', 'paxgusdt@kline_15m', 'paxgusdt@kline_1h', 'paxgusdt@kline_4h', 'paxgusdt@kline_1d'].join('/');
    const wsUrl = `wss://stream.binance.com:9443/stream?streams=${streams}`;
    console.log('[MarketFeed] Connecting to Binance WebSocket for live tick updates...');
    
    this.binanceWs = new WebSocket(wsUrl);

    this.binanceWs.on('open', () => {
      console.log('[MarketFeed] ✅ Binance WebSocket connected (live tick stream active)');
    });

    this.binanceWs.on('message', (data: WebSocket.Data) => {
      try {
        const wrapper = JSON.parse(data.toString());
        const msg = wrapper.data || wrapper;
        if (msg.e === 'kline' && msg.k) {
          const k = msg.k;
          const tf = this.intervalToTimeframe(k.i);
          if (!tf) return;
          const candle: Candle = {
            time: Math.floor(k.t / 1000),
            open: round2(Number(k.o)),
            high: round2(Number(k.h)),
            low: round2(Number(k.l)),
            close: round2(Number(k.c)),
            volume: Math.round(Number(k.v)),
          };
          const arr = this.candlesByTf.get(tf) || [];
          if (arr.length > 0 && arr[arr.length - 1].time === candle.time) {
            arr[arr.length - 1] = candle;
          } else {
            arr.push(candle);
            if (arr.length > 300) arr.shift();
          }
          this.candlesByTf.set(tf, arr);
          this.lastUpdatedTfs.add(tf);
          this.binanceWsReceived = true;
          this.lastBinanceMessageAt = Date.now();
          this.lastBinancePrice = candle.close;
          this.updateTickPrice(candle.close);
        } else if (msg.p) {
          const price = parseFloat(msg.p);
          this.binanceWsReceived = true;
          this.lastBinanceMessageAt = Date.now();
          this.lastBinancePrice = price;
          this.updateTickPrice(price);
        }
      } catch (e) {
        // Ignore parse errors
      }
    });

    this.binanceWs.on('error', (err) => {
      console.error('[MarketFeed] Binance WebSocket error:', err.message);
    });

    this.binanceWs.on('close', () => {
      console.log('[MarketFeed] Binance WebSocket closed. Reconnecting in 5s...');
      setTimeout(() => this.connectBinanceWebSocket(), 5000);
    });
  }

  public async syncExternalMarketData(): Promise<boolean> {
    if (this.lastExternalSync > 0 && Date.now() - this.lastExternalSync < 60000) {
      console.log('[MarketFeed] Sync skipped: cooldown active (wait 60s)');
      return true;
    }

    if (isWeekend()) {
      console.log('[MarketFeed] Weekend detected -> switching to Binance PAXGUSDT (24/7 real data)');
      return await this.syncBinance();
    }

    if (!this.apiKey) {
      console.warn('[MarketFeed] API key missing. Using adaptive stream.');
      return false;
    }
    console.log('[MarketFeed] Weekday -> using Twelve Data XAU/USD (sequential sync)');
    return await this.syncTwelveData();
  }

  private async syncBinance(): Promise<boolean> {
    try {
      const results = await Promise.all(
        CONFIG.TIMEFRAMES.map(async (tf) => {
          const interval = BINANCE_INTERVALS[tf];
          const url = `https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=${interval}&limit=200`;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Binance HTTP ${res.status}`);
          const raw = (await res.json()) as unknown[];
          if (!Array.isArray(raw) || raw.length < 30) throw new Error('Insufficient klines');
          const parsed: Candle[] = raw.map((row) => {
            const arr = row as [number, string, string, string, string, string];
            return {
              time: Math.floor(Number(arr[0]) / 1000),
              open: round2(Number(arr[1])), high: round2(Number(arr[2])),
              low: round2(Number(arr[3])), close: round2(Number(arr[4])),
              volume: Math.round(Number(arr[5])),
            };
          });
          return { tf, parsed };
        })
      );
      for (const { tf, parsed } of results) {
        if (parsed.length >= 20) this.candlesByTf.set(tf, parsed);
      }
      this.update24hStats();
      const m15 = this.candlesByTf.get('M15');
      if (m15 && m15.length > 0) this.updateTickPrice(m15[m15.length - 1].close);
      this.dataSource = 'LIVE_FEED';
      this.sourceDetail = 'Binance PAXGUSDT (Weekend Live Feed)';
      this.lastExternalSync = Date.now();
      console.log('[MarketFeed] ✅ Binance PAXGUSDT synced (real 24/7 data).');
      return true;
    } catch (error) {
      console.error('[MarketFeed] Binance sync failed:', error);
      return await this.syncTwelveData();
    }
  }

  private async syncTwelveData(): Promise<boolean> {
    try {
      for (const tf of CONFIG.TIMEFRAMES) {
        const interval = TD_INTERVALS[tf];
        const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD&interval=${interval}&apikey=${this.apiKey}&outputsize=200`;
        const res = await fetch(url);
        if (res.status === 429) {
          console.warn(`[MarketFeed] Rate limit (429) on ${tf}. Waiting 15s...`);
          await new Promise(r => setTimeout(r, 15000));
          const retryRes = await fetch(url);
          if (!retryRes.ok) throw new Error(`HTTP ${retryRes.status} after retry`);
          await this.processTdResponse(tf, await retryRes.json());
        } else if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        } else {
          await this.processTdResponse(tf, await res.json());
        }
        await new Promise(r => setTimeout(r, 2000));
      }
      this.update24hStats();
      const m15 = this.candlesByTf.get('M15');
      if (m15 && m15.length > 0) this.updateTickPrice(m15[m15.length - 1].close);
      this.dataSource = 'LIVE_FEED';
      this.sourceDetail = 'Twelve Data Institutional Feed (XAU/USD)';
      this.lastExternalSync = Date.now();
      console.log('[MarketFeed] ✅ Twelve Data synced REAL market data.');
      return true;
    } catch (error) {
      console.error('[MarketFeed] Twelve Data sync failed:', error);
      return await this.syncBinance();
      return false;
    }
  }

  private async processTdResponse(tf: Timeframe, data: any): Promise<void> {
    if (data.status === 'error' || !data.values) throw new Error(data.message || 'Invalid data');
    const parsed: Candle[] = data.values.reverse().map((v: any) => ({
      time: Math.floor(new Date(v.datetime).getTime() / 1000),
      open: round2(Number(v.open)), high: round2(Number(v.high)),
      low: round2(Number(v.low)), close: round2(Number(v.close)),
      volume: Math.round(Number(v.volume) || 100),
    }));
    if (parsed.length > 10) this.candlesByTf.set(tf, parsed);
  }

  private update24hStats(): void {
    const h1 = this.candlesByTf.get('H1');
    if (h1 && h1.length >= 24) {
      const last24 = h1.slice(-24);
      this.anchorOpen24h = last24[0].open;
      this.high24h = round2(Math.max(...last24.map((c) => c.high)));
      this.low24h = round2(Math.min(...last24.map((c) => c.low)));
    }
  }

  private updateTickPrice(mid: number): void {
    const session = detectTradingSession();
    const spread = session === 'ASIA' ? 0.32 : session === 'OVERLAP_LDN_NY' ? 0.18 : 0.24;
    if (mid > this.high24h) this.high24h = round2(mid);
    if (mid < this.low24h) this.low24h = round2(mid);
    const d1 = this.candlesByTf.get('D1');
    const marketOpen = round2(d1 && d1.length > 0 ? d1[d1.length - 1].open : this.anchorOpen24h);
    this.currentTick = {
      symbol: CONFIG.SYMBOL, bid: round2(mid - spread / 2), ask: round2(mid + spread / 2),
      mid: round2(mid), spread, marketOpen,
      openDelta: round2(mid - marketOpen),
      openDeltaPct: round2(((mid - marketOpen) / Math.max(1, marketOpen)) * 100),
      change24h: round2(mid - this.anchorOpen24h),
      change24hPct: round2(((mid - this.anchorOpen24h) / this.anchorOpen24h) * 100),
      high24h: this.high24h, low24h: this.low24h, session,
      source: this.dataSource, sourceDetail: this.sourceDetail, timestamp: Date.now(),
    };
  }


  private intervalToTimeframe(interval: string): Timeframe | null {
    const map: Record<string, Timeframe> = { '5m': 'M5', '15m': 'M15', '1h': 'H1', '4h': 'H4', '1d': 'D1' };
    return map[interval] || null;
  }

  public stepRealTimeTick(): { tick: MarketTick; updatedCandles: Record<Timeframe, Candle> } {
    const stale = this.lastBinanceMessageAt > 0 && (Date.now() - this.lastBinanceMessageAt > 30000);
    if (this.binanceWsReceived && this.lastBinancePrice > 0 && !stale) {
      if (Math.abs(this.lastBinancePrice - this.currentTick.mid) > 0.01) {
        this.updateTickPrice(this.lastBinancePrice);
      }
    } else {
      if (stale && this.lastBinanceMessageAt > 0) {
        console.log('[MarketFeed] Binance stale -> HTTP poll fallback');
        fetch('https://api.binance.com/api/v3/ticker/price?symbol=PAXGUSDT')
          .then(r => r.json())
          .then(d => { if (d.price) this.updateTickPrice(parseFloat(d.price)); })
          .catch(() => {});
      }
    }
    const updated: Record<string, Candle> = {};
    for (const tf of this.lastUpdatedTfs) {
      const arr = this.candlesByTf.get(tf);
      if (arr && arr.length > 0) updated[tf] = arr[arr.length - 1];
    }
    this.lastUpdatedTfs.clear();
    return { tick: this.currentTick, updatedCandles: updated as Record<Timeframe, Candle> };
  }

  public getLastExternalSync(): number { return this.lastExternalSync; }
}
