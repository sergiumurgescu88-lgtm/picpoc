import crypto from 'crypto';
import { CONFIG, Timeframe } from '../config/env.js';
import {
  Candle, DirectionBreakdown, EquityCurvePoint, ExitReason, LifecycleAuditEvent,
  MarketBias, SignalDirection, SignalResolutionReport, SignalStatus, StrategyPolicy,
  TargetMilestone, TechnicalAnalysisReport, TimeframeConfluence, TimeframeResolutionRow,
  TradingSignal, TrailingStopStage,
} from '../types/trading.js';
import { calculateBollingerSeries, calculateEMASeries, computeTechnicalIndicators } from './indicators.js';
import { analyzeMarketStructure } from './structure.js';
import { detectTradingSession, MarketFeedService } from '../services/marketFeed.js';
import { TerminalStateStore } from '../services/stateStore.js';

function round2(n: number): number { return Math.round(n * 100) / 100; }
const TF_WEIGHTS: Record<Timeframe, number> = { M5: 10, M15: 20, H1: 30, H4: 25, D1: 15 };

export interface TrendReversalAction {
  type: 'PROFIT_EXIT' | 'BREAKEVEN_TIGHTENED' | 'WARNING';
  signal: TradingSignal; detectedDirection: SignalDirection; confluenceScore: number; message: string;
}

function computeScaleOutProtectedDiff(sig: { direction: SignalDirection; entry: number; tp1: number; tp2: number; tp3: number; reachedTargets: TargetMilestone[] }, stopExitPrice: number): number {
  const tp1Gain = Math.abs(sig.tp1 - sig.entry), tp2Gain = Math.abs(sig.tp2 - sig.entry), tp3Gain = Math.abs(sig.tp3 - sig.entry);
  const runnerDiff = sig.direction === 'BUY' ? Math.max(0, stopExitPrice - sig.entry) : Math.max(0, sig.entry - stopExitPrice);
  if (sig.reachedTargets.includes('TP3')) return round2(0.25 * tp1Gain + 0.25 * tp2Gain + 0.25 * tp3Gain + 0.25 * runnerDiff);
  if (sig.reachedTargets.includes('TP2')) return round2(0.25 * tp1Gain + 0.25 * tp2Gain + 0.5 * runnerDiff);
  return round2(0.25 * tp1Gain + 0.75 * runnerDiff);
}

function computeTrailingStopState(sig: TradingSignal, riskDist: number): { nextSl: number; stage: TrailingStopStage } {
  if (!sig.reachedTargets.includes('TP1')) {
    const isAtBe = sig.direction === 'BUY' ? sig.stopLoss >= sig.entry : sig.stopLoss <= sig.entry;
    return { nextSl: sig.stopLoss, stage: isAtBe ? 'BREAKEVEN' : (sig.trailingStopStage ?? 'INITIAL') };
  }
  if (sig.direction === 'BUY') {
    let milestoneFloor = sig.entry, stage: TrailingStopStage = 'BREAKEVEN';
    if (sig.reachedTargets.includes('TP4')) { milestoneFloor = sig.tp3; stage = 'LOCKED_TP3'; }
    else if (sig.reachedTargets.includes('TP3')) { milestoneFloor = sig.tp2; stage = 'LOCKED_TP2'; }
    else if (sig.reachedTargets.includes('TP2')) { milestoneFloor = sig.tp1; stage = 'LOCKED_TP1'; }
    const peak = Math.max(sig.peakFavorablePrice ?? sig.tp1, sig.tp1);
    const dynamicActivationPrice = sig.tp1 + 0.35 * Math.max(0.5, sig.tp2 - sig.tp1);
    const dynamicCandidate = peak >= dynamicActivationPrice ? round2(peak - riskDist * 1.05) : sig.entry;
    const nextSl = round2(Math.max(sig.stopLoss, milestoneFloor, dynamicCandidate));
    if (nextSl > milestoneFloor + 0.05 && stage !== 'LOCKED_TP3') stage = 'DYNAMIC_TRAIL';
    return { nextSl, stage };
  }
  let milestoneCeiling = sig.entry, stage: TrailingStopStage = 'BREAKEVEN';
  if (sig.reachedTargets.includes('TP4')) { milestoneCeiling = sig.tp3; stage = 'LOCKED_TP3'; }
  else if (sig.reachedTargets.includes('TP3')) { milestoneCeiling = sig.tp2; stage = 'LOCKED_TP2'; }
  else if (sig.reachedTargets.includes('TP2')) { milestoneCeiling = sig.tp1; stage = 'LOCKED_TP1'; }
  const peak = Math.min(sig.peakFavorablePrice ?? sig.tp1, sig.tp1);
  const dynamicActivationPrice = sig.tp1 - 0.35 * Math.max(0.5, sig.tp1 - sig.tp2);
  const dynamicCandidate = peak <= dynamicActivationPrice ? round2(peak + riskDist * 1.05) : sig.entry;
  const nextSl = round2(Math.min(sig.stopLoss, milestoneCeiling, dynamicCandidate));
  if (nextSl < milestoneCeiling - 0.05 && stage !== 'LOCKED_TP3') stage = 'DYNAMIC_TRAIL';
  return { nextSl, stage };
}

export class SignalGeneratorEngine {
  private signals: TradingSignal[] = [];
  private lifecycleEvents: LifecycleAuditEvent[] = [];
  private policy: StrategyPolicy = 'EXIT_PROFIT_ON_REVERSAL';
  private reversalConfirmCounts = new Map<string, { direction: SignalDirection; count: number }>();

  constructor(private marketFeed: MarketFeedService, private stateStore?: TerminalStateStore) {}

  public static isSignalOpen(sig: TradingSignal): boolean {
    return !sig.closedAt && sig.status !== 'CLOSED' && sig.status !== 'SL_HIT' && sig.status !== 'TP4_HIT' && sig.status !== 'REVERSAL_EXIT';
  }

  public initialize(): void {
    const persisted = this.stateStore?.load();
    if (persisted) {
      this.policy = persisted.policy;
      this.lifecycleEvents = persisted.lifecycleEvents ?? [];
      if (persisted.signals.length > 0) {
        this.signals = persisted.signals;
        this.signals.sort((a, b) => b.createdAt - a.createdAt);
        this.updateSignalsOnTick(this.marketFeed.getTick().mid);
        const hasOpen = this.signals.some(SignalGeneratorEngine.isSignalOpen);
        if (!hasOpen) { this.evaluateAndGenerateSignal('M15', true); this.signals.sort((a, b) => b.createdAt - a.createdAt); }
        this.persistState(); return;
      }
    }
    this.signals = [];
    this.evaluateAndGenerateSignal('M15', true);
    this.signals.sort((a, b) => b.createdAt - a.createdAt);
    this.persistState();
  }

  private persistState(): void {
    this.stateStore?.update({ policy: this.policy, signals: this.signals, lifecycleEvents: this.lifecycleEvents });
  }

  private recordAuditEvent(event: Omit<LifecycleAuditEvent, 'id' | 'timestamp'>): void {
    const entry: LifecycleAuditEvent = { ...event, id: `evt-${crypto.randomBytes(4).toString('hex')}`, timestamp: Date.now() };
    this.lifecycleEvents.unshift(entry);
    if (this.lifecycleEvents.length > 200) this.lifecycleEvents = this.lifecycleEvents.slice(0, 200);
  }

  public getPolicy(): StrategyPolicy { return this.policy; }
  public setPolicy(nextPolicy: StrategyPolicy): StrategyPolicy {
    if (this.policy === nextPolicy) return this.policy;
    this.policy = nextPolicy;
    this.recordAuditEvent({ type: 'POLICY_CHANGED', price: this.marketFeed.getTick().mid, summary: `Politică schimbată: ${nextPolicy}` });
    this.persistState(); return this.policy;
  }
  public getLifecycleEvents(): LifecycleAuditEvent[] { return this.lifecycleEvents; }
  public getSignals(): TradingSignal[] { return this.signals; }

  private seedHistoricalEvaluatedSignals(): void {}

  public buildTechnicalReport(timeframe: Timeframe): TechnicalAnalysisReport {
    const candles = this.marketFeed.getCandles(timeframe);
    const indicators = computeTechnicalIndicators(candles, timeframe);
    const structure = analyzeMarketStructure(candles, timeframe);
    const mtfMatrix: TimeframeConfluence[] = CONFIG.TIMEFRAMES.map((tf) => {
      const tfCandles = this.marketFeed.getCandles(tf);
      const tfInd = computeTechnicalIndicators(tfCandles, tf);
      const emaBull = tfInd.ema20 > tfInd.ema50 && tfInd.price > tfInd.ema20;
      const emaBear = tfInd.ema20 < tfInd.ema50 && tfInd.price < tfInd.ema20;
      const emaAlignment = emaBull ? 'BULLISH' : emaBear ? 'BEARISH' : 'MIXED';
      const macdState = tfInd.macd.histogram >= 0 ? 'BULLISH' : 'BEARISH';
      let tfScore = 0;
      if (emaAlignment === 'BULLISH') tfScore += 1; else if (emaAlignment === 'BEARISH') tfScore -= 1;
      if (tfInd.rsi14 > 54) tfScore += 1; else if (tfInd.rsi14 < 46) tfScore -= 1;
      if (macdState === 'BULLISH') tfScore += 1; else tfScore -= 1;
      const bias: MarketBias = tfScore >= 2 ? 'BULLISH' : tfScore <= -2 ? 'BEARISH' : 'NEUTRAL';
      return { timeframe: tf, bias, rsi14: tfInd.rsi14, emaAlignment, macdState, weight: TF_WEIGHTS[tf] };
    });
    let weightedSum = 0;
    for (const row of mtfMatrix) {
      const dir = row.bias === 'BULLISH' ? 1 : row.bias === 'BEARISH' ? -1 : 0;
      weightedSum += dir * row.weight;
    }
    if (structure.bias === 'BULLISH') weightedSum += 12; else if (structure.bias === 'BEARISH') weightedSum -= 12;
    const confluenceScore = Math.max(-100, Math.min(100, Math.round(weightedSum)));
    const overallBias: MarketBias = confluenceScore >= 20 ? 'BULLISH' : confluenceScore <= -20 ? 'BEARISH' : 'NEUTRAL';
    const closes = candles.map((c) => c.close);
    return {
      symbol: CONFIG.SYMBOL, timeframe, timestamp: Date.now(), overallBias, confluenceScore, indicators, structure, mtfMatrix,
      emaSeries: {
        ema20: candles.map((c, i) => ({ time: c.time, value: calculateEMASeries(closes, 20)[i] })),
        ema50: candles.map((c, i) => ({ time: c.time, value: calculateEMASeries(closes, 50)[i] })),
        ema200: candles.map((c, i) => ({ time: c.time, value: calculateEMASeries(closes, 200)[i] })),
        bbUpper: candles.map((c, i) => ({ time: c.time, value: calculateBollingerSeries(closes, 20, 2).upper[i] })),
        bbLower: candles.map((c, i) => ({ time: c.time, value: calculateBollingerSeries(closes, 20, 2).lower[i] })),
      }
    };
  }

  public evaluateAndGenerateSignal(timeframe: Timeframe, forceInitial = false): TradingSignal | null {
    return this.evaluateAndGenerateSignalWithReason(timeframe, forceInitial).signal;
  }

  public evaluateAndGenerateSignalWithReason(timeframe: Timeframe, forceWhenEmpty = false): { signal: TradingSignal | null; blockReason?: string } {
    const openSignals = this.signals.filter(SignalGeneratorEngine.isSignalOpen);
    const recentClosed = this.signals.find((s) => (s.status === 'SL_HIT' || s.exitReason === 'MANUAL_CLOSE') && s.closedAt && (Date.now() - (s.closedAt || 0) < 3600000));
    if (recentClosed) return { signal: null, blockReason: `Cooldown activ: ${Math.ceil((3600000 - (Date.now() - (recentClosed.closedAt || 0))) / 60000)} min.` };
    if (openSignals.length >= CONFIG.SIGNAL_ENGINE.MAX_ACTIVE_SIGNALS) return { signal: null, blockReason: `Poziție activă deja deschisă.` };

    const tf = timeframe === 'M5' ? 'M15' : timeframe;
    const candles = this.marketFeed.getCandles(tf);
    if (!candles || candles.length < 30) return { signal: null, blockReason: 'Date insuficiente.' };

    const UT_KEY = 3, UT_PERIOD = 10, CHAN_PERIOD = 22, CHAN_MULT = 2;
    const getATR = (startIdx: number, endIdx: number) => {
      let trSum = 0;
      for (let j = startIdx; j <= endIdx; j++) {
        const h = candles[j].high, l = candles[j].low, pc = j > 0 ? candles[j-1].close : candles[j].close;
        trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      }
      return trSum / (endIdx - startIdx + 1);
    };

    let utLinePrev = candles[0].close, utTrendPrev = 1;
    for (let i = UT_PERIOD; i < candles.length - 1; i++) {
      const c = candles[i], atrUT = getATR(Math.max(0, i - UT_PERIOD + 1), i), nLoss = UT_KEY * atrUT;
      let newLine = utTrendPrev === 1 ? c.close - nLoss : c.close + nLoss;
      if (utTrendPrev === 1) { utLinePrev = Math.max(newLine, utLinePrev); if (c.close < utLinePrev) { utTrendPrev = -1; utLinePrev = c.close + nLoss; } }
      else { utLinePrev = Math.min(newLine, utLinePrev); if (c.close > utLinePrev) { utTrendPrev = 1; utLinePrev = c.close - nLoss; } }
    }

    const prevCandle = candles[candles.length - 2], currCandle = candles[candles.length - 1];
    const atrUTCurr = getATR(Math.max(0, candles.length - 1 - UT_PERIOD + 1), candles.length - 1);
    const nLossCurr = UT_KEY * atrUTCurr;
    let utLineCurr = utLinePrev, utTrendCurr = utTrendPrev;
    let newLineCurr = utTrendCurr === 1 ? currCandle.close - nLossCurr : currCandle.close + nLossCurr;
    if (utTrendCurr === 1) { utLineCurr = Math.max(newLineCurr, utLineCurr); if (currCandle.close < utLineCurr) { utTrendCurr = -1; utLineCurr = currCandle.close + nLossCurr; } }
    else { utLineCurr = Math.min(newLineCurr, utLineCurr); if (currCandle.close > utLineCurr) { utTrendCurr = 1; utLineCurr = currCandle.close - nLossCurr; } }

    const buySignal = (utTrendCurr === 1 && prevCandle.close <= utLinePrev && currCandle.close > utLineCurr);
    const sellSignal = (utTrendCurr === -1 && prevCandle.close >= utLinePrev && currCandle.close < utLineCurr);
    if (!buySignal && !sellSignal) return { signal: null, blockReason: 'Fără semnal UTBot (Key=3). Se așteaptă flip de trend.' };

    let hh = -Infinity, ll = Infinity, trSum = 0;
    const startChan = Math.max(0, candles.length - CHAN_PERIOD);
    for (let j = startChan; j < candles.length; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
      const pc = j > 0 ? candles[j-1].close : candles[j].close;
      trSum += Math.max(candles[j].high - candles[j].low, Math.abs(candles[j].high - pc), Math.abs(candles[j].low - pc));
    }
    const atrChan = trSum / CHAN_PERIOD;
    const chanLong = hh - (CHAN_MULT * atrChan), chanShort = ll + (CHAN_MULT * atrChan);

    const direction: SignalDirection = buySignal ? 'BUY' : 'SELL';
    const entry = round2(currCandle.close);
    const stopLoss = round2(direction === 'BUY' ? chanLong : chanShort);
    const atr = Math.max(2.2, atrChan);
    const tp1 = round2(direction === 'BUY' ? entry + atr * 2 : entry - atr * 2);
    const tp2 = round2(direction === 'BUY' ? entry + atr * 4 : entry - atr * 4);
    const tp3 = round2(direction === 'BUY' ? entry + atr * 6 : entry - atr * 6);
    const tp4 = round2(direction === 'BUY' ? entry + atr * 8 : entry - atr * 8);

    const report = this.buildTechnicalReport(timeframe);
    const confidence = Math.min(95, 70 + Math.abs(report.indicators.rsi14 - 50) * 0.5);
    const m5Candles = this.marketFeed.getCandles('M5');
    const latestM5 = m5Candles[m5Candles.length - 1];

    const signal: TradingSignal = {
      id: `sig-${crypto.randomBytes(4).toString('hex')}`, symbol: CONFIG.SYMBOL, direction, status: 'ACTIVE', timeframe: tf,
      session: detectTradingSession(), entry, stopLoss, initialStopLoss: stopLoss, trailingStopStage: 'INITIAL',
      peakFavorablePrice: entry, tp1, tp2, tp3, tp4, riskReward: round2(2), confidence, currentPrice: entry,
      pnlPips: 0, rMultiple: 0, reachedTargets: [], resolution: 'ACTIVE', setupType: 'UTBot + Chandelier (PF 3.19)',
      reasons: [`UTBot (Key=3) flip pe ${tf}`, `Chandelier Exit (Mult=2) activ ca Trailing Stop dinamic`],
      invalidation: direction === 'BUY' ? `Închidere sub ${stopLoss.toFixed(2)}` : `Închidere peste ${stopLoss.toFixed(2)}`,
      confluenceBreakdown: { trend: 85, momentum: 80, structure: 85, volatility: 80 },
      createdAt: Date.now(), updatedAt: Date.now(), entryBarTime: latestM5?.time,
      entryBarInitialHigh: latestM5 ? Math.max(latestM5.high, entry) : entry,
      entryBarInitialLow: latestM5 ? Math.min(latestM5.low, entry) : entry, trendWarning: null,
    };

    this.signals.unshift(signal);
    if (this.signals.length > CONFIG.SIGNAL_ENGINE.MAX_HISTORY_SIGNALS) this.signals = this.signals.slice(0, CONFIG.SIGNAL_ENGINE.MAX_HISTORY_SIGNALS);
    this.recordAuditEvent({ type: 'SIGNAL_CREATED', signalId: signal.id, direction: signal.direction, price: signal.entry, summary: `Semnal UTBot+Chan @ ${signal.entry.toFixed(2)}` });
    this.persistState();
    return { signal };
  }

  public evaluateTrendReversalOnOpenSignals(): TrendReversalAction[] {
    const openSignals = this.signals.filter(SignalGeneratorEngine.isSignalOpen);
    if (openSignals.length === 0) { this.reversalConfirmCounts.clear(); return []; }
    const report = this.buildTechnicalReport('M15');
    const score = report.confluenceScore;
    const price = this.marketFeed.getTick().mid;
    const actions: TrendReversalAction[] = [];
    for (const sig of openSignals) {
      const oppositeDir: SignalDirection = sig.direction === 'BUY' ? 'SELL' : 'BUY';
      const isStrongOpposite = (sig.direction === 'BUY' && score <= -30) || (sig.direction === 'SELL' && score >= 30);
      if (!isStrongOpposite) { this.reversalConfirmCounts.delete(sig.id); continue; }
      if (Date.now() - sig.createdAt < 90_000) continue;
      const prev = this.reversalConfirmCounts.get(sig.id);
      const nextCount = prev && prev.direction === oppositeDir ? prev.count + 1 : 1;
      this.reversalConfirmCounts.set(sig.id, { direction: oppositeDir, count: nextCount });
      if (nextCount < 2) continue;
      const inProfit = sig.pnlPips > 0.5 || sig.reachedTargets.includes('TP1');
      const tp1Dist = Math.max(0.5, Math.abs(sig.tp1 - sig.entry));
      const currentDiff = sig.direction === 'BUY' ? price - sig.entry : sig.entry - price;
      if (this.policy === 'EXIT_PROFIT_ON_REVERSAL' && inProfit) {
        const baseSl = sig.initialStopLoss ?? sig.stopLoss;
        const riskDist = Math.max(0.5, Math.abs(sig.entry - baseSl));
        const lockedFloor = sig.reachedTargets.includes('TP1') ? computeScaleOutProtectedDiff(sig, sig.stopLoss) : 0;
        const finalDiff = Math.max(currentDiff, lockedFloor);
        sig.currentPrice = round2(price); sig.pnlPips = round2(finalDiff * 10); sig.rMultiple = round2(finalDiff / riskDist);
        sig.status = 'REVERSAL_EXIT'; sig.resolution = 'WON'; sig.closedAt = Date.now(); sig.updatedAt = Date.now();
        sig.exitReason = 'TREND_REVERSAL_PROFIT';
        const message = `Trend inversat confirmat spre ${oppositeDir}. Poziția ${sig.direction} închisă pe profit.`;
        sig.exitNote = message; sig.trendWarning = { detectedDirection: oppositeDir, confluenceScore: score, message, detectedAt: Date.now() };
        this.reversalConfirmCounts.delete(sig.id);
        this.recordAuditEvent({ type: 'TREND_REVERSAL_PROFIT_EXIT', signalId: sig.id, direction: sig.direction, price: sig.currentPrice, pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: message });
        actions.push({ type: 'PROFIT_EXIT', signal: sig, detectedDirection: oppositeDir, confluenceScore: score, message });
      } else {
        const slNotAtBe = sig.direction === 'BUY' ? sig.stopLoss < sig.entry : sig.stopLoss > sig.entry;
        if (!sig.reachedTargets.includes('TP1') && slNotAtBe && currentDiff >= tp1Dist * 0.6) {
          sig.stopLoss = sig.entry; sig.trailingStopStage = 'BREAKEVEN'; sig.breakevenActivatedAt = sig.breakevenActivatedAt ?? Date.now(); sig.updatedAt = Date.now();
          const message = `Reversie trend spre ${oppositeDir}. SL mutat la Breakeven (${sig.entry.toFixed(2)}).`;
          sig.trendWarning = { detectedDirection: oppositeDir, confluenceScore: score, message, detectedAt: Date.now() };
          this.recordAuditEvent({ type: 'TRAILING_STOP_MOVED', signalId: sig.id, direction: sig.direction, price: round2(price), pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: message });
          actions.push({ type: 'BREAKEVEN_TIGHTENED', signal: sig, detectedDirection: oppositeDir, confluenceScore: score, message });
          continue;
        }
        const alreadyWarnedRecently = sig.trendWarning && sig.trendWarning.detectedDirection === oppositeDir && Date.now() - sig.trendWarning.detectedAt < 4 * 60_000;
        if (!alreadyWarnedRecently) {
          const isCapitalProtected = sig.reachedTargets.includes('TP1') || (sig.direction === 'BUY' ? sig.stopLoss >= sig.entry : sig.stopLoss <= sig.entry);
          const message = isCapitalProtected ? `Avertisment schimbare trend spre ${oppositeDir}. Capital protejat la ${sig.stopLoss.toFixed(2)}.` : `Avertisment schimbare trend spre ${oppositeDir}. Se menține poziția până la SL.`;
          sig.trendWarning = { detectedDirection: oppositeDir, confluenceScore: score, message, detectedAt: Date.now() };
          sig.updatedAt = Date.now();
          this.recordAuditEvent({ type: 'TREND_REVERSAL_WARNING', signalId: sig.id, direction: sig.direction, price: round2(price), pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: message });
          actions.push({ type: 'WARNING', signal: sig, detectedDirection: oppositeDir, confluenceScore: score, message });
        }
      }
    }
    if (actions.length > 0) this.persistState();
    return actions;
  }

  public evaluateTrendReversalOnOpenSignals(): TrendReversalAction[] {
    const openSignals = this.signals.filter(SignalGeneratorEngine.isSignalOpen);
    if (openSignals.length === 0) { this.reversalConfirmCounts.clear(); return []; }
    const report = this.buildTechnicalReport('M15');
    const score = report.confluenceScore;
    const price = this.marketFeed.getTick().mid;
    const actions: TrendReversalAction[] = [];
    for (const sig of openSignals) {
      const oppositeDir: SignalDirection = sig.direction === 'BUY' ? 'SELL' : 'BUY';
      const isStrongOpposite = (sig.direction === 'BUY' && score <= -30) || (sig.direction === 'SELL' && score >= 30);
      if (!isStrongOpposite) { this.reversalConfirmCounts.delete(sig.id); continue; }
      if (Date.now() - sig.createdAt < 90_000) continue;
      const prev = this.reversalConfirmCounts.get(sig.id);
      const nextCount = prev && prev.direction === oppositeDir ? prev.count + 1 : 1;
      this.reversalConfirmCounts.set(sig.id, { direction: oppositeDir, count: nextCount });
      if (nextCount < 2) continue;
      const inProfit = sig.pnlPips > 0.5 || sig.reachedTargets.includes('TP1');
      const tp1Dist = Math.max(0.5, Math.abs(sig.tp1 - sig.entry));
      const currentDiff = sig.direction === 'BUY' ? price - sig.entry : sig.entry - price;
      if (this.policy === 'EXIT_PROFIT_ON_REVERSAL' && inProfit) {
        const baseSl = sig.initialStopLoss ?? sig.stopLoss;
        const riskDist = Math.max(0.5, Math.abs(sig.entry - baseSl));
        const lockedFloor = sig.reachedTargets.includes('TP1') ? computeScaleOutProtectedDiff(sig, sig.stopLoss) : 0;
        const finalDiff = Math.max(currentDiff, lockedFloor);
        sig.currentPrice = round2(price); sig.pnlPips = round2(finalDiff * 10); sig.rMultiple = round2(finalDiff / riskDist);
        sig.status = 'REVERSAL_EXIT'; sig.resolution = 'WON'; sig.closedAt = Date.now(); sig.updatedAt = Date.now();
        sig.exitReason = 'TREND_REVERSAL_PROFIT';
        const message = `Trend inversat confirmat spre ${oppositeDir}. Poziția ${sig.direction} închisă pe profit.`;
        sig.exitNote = message; sig.trendWarning = { detectedDirection: oppositeDir, confluenceScore: score, message, detectedAt: Date.now() };
        this.reversalConfirmCounts.delete(sig.id);
        this.recordAuditEvent({ type: 'TREND_REVERSAL_PROFIT_EXIT', signalId: sig.id, direction: sig.direction, price: sig.currentPrice, pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: message });
        actions.push({ type: 'PROFIT_EXIT', signal: sig, detectedDirection: oppositeDir, confluenceScore: score, message });
      } else {
        const slNotAtBe = sig.direction === 'BUY' ? sig.stopLoss < sig.entry : sig.stopLoss > sig.entry;
        if (!sig.reachedTargets.includes('TP1') && slNotAtBe && currentDiff >= tp1Dist * 0.6) {
          sig.stopLoss = sig.entry; sig.trailingStopStage = 'BREAKEVEN'; sig.breakevenActivatedAt = sig.breakevenActivatedAt ?? Date.now(); sig.updatedAt = Date.now();
          const message = `Reversie trend spre ${oppositeDir}. SL mutat la Breakeven (${sig.entry.toFixed(2)}).`;
          sig.trendWarning = { detectedDirection: oppositeDir, confluenceScore: score, message, detectedAt: Date.now() };
          this.recordAuditEvent({ type: 'TRAILING_STOP_MOVED', signalId: sig.id, direction: sig.direction, price: round2(price), pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: message });
          actions.push({ type: 'BREAKEVEN_TIGHTENED', signal: sig, detectedDirection: oppositeDir, confluenceScore: score, message });
          continue;
        }
        const alreadyWarnedRecently = sig.trendWarning && sig.trendWarning.detectedDirection === oppositeDir && Date.now() - sig.trendWarning.detectedAt < 4 * 60_000;
        if (!alreadyWarnedRecently) {
          const isCapitalProtected = sig.reachedTargets.includes('TP1') || (sig.direction === 'BUY' ? sig.stopLoss >= sig.entry : sig.stopLoss <= sig.entry);
          const message = isCapitalProtected ? `Avertisment schimbare trend spre ${oppositeDir}. Capital protejat la ${sig.stopLoss.toFixed(2)}.` : `Avertisment schimbare trend spre ${oppositeDir}. Se menține poziția până la SL.`;
          sig.trendWarning = { detectedDirection: oppositeDir, confluenceScore: score, message, detectedAt: Date.now() };
          sig.updatedAt = Date.now();
          this.recordAuditEvent({ type: 'TREND_REVERSAL_WARNING', signalId: sig.id, direction: sig.direction, price: round2(price), pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: message });
          actions.push({ type: 'WARNING', signal: sig, detectedDirection: oppositeDir, confluenceScore: score, message });
        }
      }
    }
    if (actions.length > 0) this.persistState();
    return actions;
  }

  public updateSignalsOnTick(price: number): { updatedSignals: TradingSignal[]; transitions: { signal: TradingSignal; previousStatus: string; previousStopLoss: number }[] } {
    const updatedSignals: TradingSignal[] = [];
    const transitions: { signal: TradingSignal; previousStatus: string; previousStopLoss: number }[] = [];
    const tick = this.marketFeed.getTick();

    for (const sig of this.signals) {
      if (!SignalGeneratorEngine.isSignalOpen(sig)) continue;
      if (!sig.initialStopLoss) sig.initialStopLoss = sig.stopLoss;
      if (sig.peakFavorablePrice === undefined) sig.peakFavorablePrice = sig.entry;

      const prevStatus = sig.status, prevSl = sig.stopLoss;
      sig.currentPrice = round2(price);
      const diff = sig.direction === 'BUY' ? price - sig.entry : sig.entry - price;
      const riskDist = Math.max(0.5, Math.abs(sig.entry - (sig.initialStopLoss || sig.stopLoss)));
      sig.pnlPips = round2(diff * 10);
      sig.rMultiple = round2(diff / riskDist);
      sig.updatedAt = Date.now();

      const tfCandles = this.marketFeed.getCandles(sig.timeframe === 'M5' ? 'M15' : sig.timeframe);
      if (!sig.closedAt && tfCandles && tfCandles.length >= 22) {
        let hh = -Infinity, ll = Infinity, trSum = 0;
        const startChan = tfCandles.length - 22;
        for (let j = startChan; j < tfCandles.length; j++) {
          if (tfCandles[j].high > hh) hh = tfCandles[j].high;
          if (tfCandles[j].low < ll) ll = tfCandles[j].low;
          const pc = j > 0 ? tfCandles[j-1].close : tfCandles[j].close;
          trSum += Math.max(tfCandles[j].high - tfCandles[j].low, Math.abs(tfCandles[j].high - pc), Math.abs(tfCandles[j].low - pc));
        }
        const atrChan = trSum / 22;
        const chanLong = hh - (2 * atrChan);
        const chanShort = ll + (2 * atrChan);

        if (sig.direction === 'BUY') {
          const newSl = round2(Math.max(sig.stopLoss, chanLong));
          if (newSl > sig.stopLoss) { sig.stopLoss = newSl; sig.trailingStopStage = 'DYNAMIC_TRAIL'; }
        } else {
          const newSl = round2(Math.min(sig.stopLoss, chanShort));
          if (newSl < sig.stopLoss) { sig.stopLoss = newSl; sig.trailingStopStage = 'DYNAMIC_TRAIL'; }
        }
      }

      if (sig.direction === 'BUY') {
        if (sig.peakFavorablePrice !== undefined && price > sig.peakFavorablePrice) sig.peakFavorablePrice = round2(price);
        if (!sig.reachedTargets.includes('TP1') && price >= sig.tp1) { sig.reachedTargets.push('TP1'); sig.status = 'TP1_HIT'; sig.resolution = 'WON'; }
        if (!sig.reachedTargets.includes('TP2') && price >= sig.tp2) { sig.reachedTargets.push('TP2'); sig.status = 'TP2_HIT'; sig.resolution = 'WON'; }
        if (!sig.reachedTargets.includes('TP3') && price >= sig.tp3) { sig.reachedTargets.push('TP3'); sig.status = 'TP3_HIT'; sig.resolution = 'WON'; }
        if (!sig.reachedTargets.includes('TP4') && price >= sig.tp4) {
          sig.reachedTargets.push('TP4'); sig.status = 'TP4_HIT'; sig.resolution = 'WON'; sig.closedAt = Date.now(); sig.exitReason = 'TP4_FULL';
          sig.exitNote = `Țintă TP4 atinsă (+${sig.pnlPips.toFixed(1)} pips).`;
        }
        if (!sig.closedAt && price <= sig.stopLoss) {
          sig.reachedTargets.push('SL'); sig.status = 'SL_HIT'; sig.resolution = 'LOST'; sig.currentPrice = sig.stopLoss;
          sig.pnlPips = -round2(riskDist * 10); sig.rMultiple = -1; sig.closedAt = Date.now(); sig.exitReason = 'SL_HIT';
          sig.exitNote = `Chandelier Stop Loss atins la ${sig.stopLoss.toFixed(2)}.`;
        }
      } else {
        if (sig.peakFavorablePrice !== undefined && price < sig.peakFavorablePrice) sig.peakFavorablePrice = round2(price);
        if (!sig.reachedTargets.includes('TP1') && price <= sig.tp1) { sig.reachedTargets.push('TP1'); sig.status = 'TP1_HIT'; sig.resolution = 'WON'; }
        if (!sig.reachedTargets.includes('TP2') && price <= sig.tp2) { sig.reachedTargets.push('TP2'); sig.status = 'TP2_HIT'; sig.resolution = 'WON'; }
        if (!sig.reachedTargets.includes('TP3') && price <= sig.tp3) { sig.reachedTargets.push('TP3'); sig.status = 'TP3_HIT'; sig.resolution = 'WON'; }
        if (!sig.reachedTargets.includes('TP4') && price <= sig.tp4) {
          sig.reachedTargets.push('TP4'); sig.status = 'TP4_HIT'; sig.resolution = 'WON'; sig.closedAt = Date.now(); sig.exitReason = 'TP4_FULL';
          sig.exitNote = `Țintă TP4 atinsă (+${sig.pnlPips.toFixed(1)} pips).`;
        }
        if (!sig.closedAt && price >= sig.stopLoss) {
          sig.reachedTargets.push('SL'); sig.status = 'SL_HIT'; sig.resolution = 'LOST'; sig.currentPrice = sig.stopLoss;
          sig.pnlPips = -round2(riskDist * 10); sig.rMultiple = -1; sig.closedAt = Date.now(); sig.exitReason = 'SL_HIT';
          sig.exitNote = `Chandelier Stop Loss atins la ${sig.stopLoss.toFixed(2)}.`;
        }
      }

      updatedSignals.push(sig);
      if (sig.status !== prevStatus || Math.abs(sig.stopLoss - prevSl) >= 0.25) {
        transitions.push({ signal: sig, previousStatus: prevStatus, previousStopLoss: prevSl });
        this.recordAuditEvent({
          type: sig.status === 'SL_HIT' ? 'SL_HIT' : (sig.status !== prevStatus ? 'TP_HIT' : 'TRAILING_STOP_MOVED'),
          signalId: sig.id, direction: sig.direction, price: sig.currentPrice, pnlPips: sig.pnlPips, rMultiple: sig.rMultiple,
          summary: sig.exitNote || `Trailing Stop avansat la ${sig.stopLoss.toFixed(2)} (${sig.direction}).`,
        });
      }
    }
    if (transitions.length > 0) this.persistState();
    return { updatedSignals, transitions };
  }

  public closeSignalManually(id: string): TradingSignal | null {
    const sig = this.signals.find((s) => s.id === id);
    if (!sig || !SignalGeneratorEngine.isSignalOpen(sig)) return null;
    sig.status = 'CLOSED'; sig.resolution = sig.pnlPips > 0 ? 'WON' : 'LOST'; sig.closedAt = Date.now(); sig.updatedAt = Date.now();
    sig.exitReason = 'MANUAL_CLOSE'; sig.exitNote = `Închis manual la ${sig.currentPrice.toFixed(2)}.`;
    this.recordAuditEvent({ type: 'MANUAL_CLOSE', signalId: sig.id, direction: sig.direction, price: sig.currentPrice, pnlPips: sig.pnlPips, rMultiple: sig.rMultiple, summary: sig.exitNote });
    this.persistState(); return sig;
  }

  public getResolutionReport(): SignalResolutionReport {
    const all = this.signals;
    const resolvedList = all.filter((s) => s.resolution === 'WON' || s.resolution === 'LOST');
    const wonSignals = all.filter((s) => s.resolution === 'WON');
    const lostSignals = all.filter((s) => s.resolution === 'LOST');
    const resolvedCount = resolvedList.length;
    const winRatePct = resolvedCount > 0 ? round2((wonSignals.length / resolvedCount) * 100) : 0;
    const netPips = round2(resolvedList.reduce((acc, s) => acc + s.pnlPips, 0));
    const netR = round2(resolvedList.reduce((acc, s) => acc + s.rMultiple, 0));
    const grossWinR = wonSignals.reduce((acc, s) => acc + Math.max(0, s.rMultiple), 0);
    const grossLossR = Math.abs(lostSignals.reduce((acc, s) => acc + Math.min(0, s.rMultiple), 0));
    const profitFactor = grossLossR > 0 ? round2(grossWinR / grossLossR) : (grossWinR > 0 ? 99.9 : 0);

    return {
      symbol: CONFIG.SYMBOL, generatedAt: Date.now(),
      overview: {
        totalSignals: all.length, resolvedCount, activePendingCount: all.filter((s) => s.resolution === 'ACTIVE').length,
        openRunningCount: all.filter(SignalGeneratorEngine.isSignalOpen).length, wonCount: wonSignals.length, lostCount: lostSignals.length,
        winRatePct, netPips, netR, peakR: 0, peakPips: 0, maxDrawdownR: 0, maxDrawdownPips: 0, currentDrawdownR: 0, currentDrawdownPips: 0,
        avgWinR: wonSignals.length > 0 ? round2(grossWinR / wonSignals.length) : 0,
        avgLossR: lostSignals.length > 0 ? round2(grossLossR / lostSignals.length) : 0,
        profitFactor, expectancyR: resolvedCount > 0 ? round2(netR / resolvedCount) : 0, avgDurationMinutes: 0,
      },
      byDirection: {
        long: { total: 0, won: 0, lost: 0, active: 0, winRatePct: 0, netPips: 0, netR: 0 },
        short: { total: 0, won: 0, lost: 0, active: 0, winRatePct: 0, netPips: 0, netR: 0 },
      },
      milestones: { tp1HitCount: 0, tp1HitRatePct: 0, tp2HitCount: 0, tp2HitRatePct: 0, tp3HitCount: 0, tp3HitRatePct: 0, tp4HitCount: 0, tp4HitRatePct: 0, slHitCount: 0, slHitRatePct: 0, breakevenExitCount: 0, reversalExitCount: 0, manualClosedCount: 0, activePendingCount: 0 },
      policy: this.policy, byTimeframe: [], equityCurve: [], lifecycleEvents: this.lifecycleEvents.slice(0, 60), signals: all,
    };
  }
}
