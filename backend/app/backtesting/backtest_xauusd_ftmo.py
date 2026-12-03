import pandas as pd
import numpy as np
from backtesting import Backtest, Strategy

ACCOUNT_SIZE = 10000.0
RISK_PER_TRADE_PCT = 0.01

def calc_ema(s, span):
    return s.ewm(span=span, adjust=False).mean()

def calc_adx(df, period=14):
    h, l, c = df["High"], df["Low"], df["Close"]
    plus_dm = h.diff()
    plus_dm[plus_dm < 0] = 0
    minus_dm = -l.diff()
    minus_dm[minus_dm < 0] = 0
    tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
    atr = tr.rolling(period).mean()
    pdi = 100 * plus_dm.rolling(period).mean() / atr
    mdi = 100 * minus_dm.rolling(period).mean() / atr
    dx = 100 * (pdi - mdi).abs() / (pdi + mdi)
    return dx.rolling(period).mean()

def calc_rsi(s, period=14):
    d = s.diff()
    g = d.clip(lower=0).rolling(period).mean()
    l_val = (-d.clip(upper=0)).rolling(period).mean()
    return 100 - (100 / (1 + g / l_val))

def calc_atr(df, period=14):
    tr = pd.concat([df["High"] - df["Low"], (df["High"] - df["Close"].shift()).abs(), (df["Low"] - df["Close"].shift()).abs()], axis=1).max(axis=1)
    return tr.rolling(period).mean()

class GoldHTFPullbackSniper(Strategy):
    def init(self):
        self.ema_200 = self.data.EMA_200
        self.ema_50 = self.data.EMA_50
        self.adx = self.data.ADX
        self.rsi = self.data.RSI
        self.atr = self.data.ATR
        self.vol_sma = self.data.Volume_SMA

    def next(self):
        if self.position:
            return

        close = self.data.Close[-1]
        low = self.data.Low[-1]
        high = self.data.High[-1]
        
        ema_200_val = self.ema_200[-1]
        adx_val = self.adx[-1]
        ema_50_val = self.ema_50[-1]
        rsi_val = self.rsi[-1]
        atr_val = self.atr[-1]
        vol = self.data.Volume[-1]
        vol_sma_val = self.vol_sma[-1]

        # SMOKE TEST MODE: Condiții relaxate pentru a valida pipeline-ul
        # În VectorBT local vei ajusta acești parametri la valori stricte (ex: ADX>25, Vol>1.5)
        whale_vol = vol > (1.0 * vol_sma_val)  # Doar volum peste medie
        
        # LONG: Trend H1 UP + Preț peste EMA50 + RSI sănătos + Volum ok
        if (close > ema_200_val and 
            close > ema_50_val and
            35.0 <= rsi_val <= 65.0 and
            whale_vol):
            
            sl_distance = 1.5 * atr_val
            tp_distance = 2.0 * sl_distance
            risk_amount = ACCOUNT_SIZE * RISK_PER_TRADE_PCT
            size = int(round(risk_amount / sl_distance)) if sl_distance > 0 else 1
            if size < 1:
                size = 1
            self.buy(sl=close - sl_distance, tp=close + tp_distance, size=size)

        # SHORT: Trend H1 DOWN + Preț sub EMA50 + RSI sănătos + Volum ok
        elif (close < ema_200_val and 
              close < ema_50_val and
              35.0 <= rsi_val <= 65.0 and
              whale_vol):
            
            sl_distance = 1.5 * atr_val
            tp_distance = 2.0 * sl_distance
            risk_amount = ACCOUNT_SIZE * RISK_PER_TRADE_PCT
            size = int(round(risk_amount / sl_distance)) if sl_distance > 0 else 1
            if size < 1:
                size = 1
            self.sell(sl=close + sl_distance, tp=close - tp_distance, size=size)

if __name__ == '__main__':
    data_path = "/var/www/societybot.online/backend/data/XAUUSD_M15.parquet"
    print("=" * 70)
    print("GOLD HTF PULLBACK SNIPER - FTMO $10k SMOKE TEST")
    print("=" * 70)
    
    df = pd.read_parquet(data_path)
    df = df.reset_index()
    df.columns = [c.lower() if isinstance(c, str) else c for c in df.columns]
    
    if "datetime" in df.columns:
        df["datetime"] = pd.to_datetime(df["datetime"])
        df = df.set_index("datetime")
    elif "timestamp" in df.columns:
        df["timestamp"] = pd.to_datetime(df["timestamp"])
        df = df.set_index("timestamp")
        
    df = df.rename(columns={
        "open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"
    })
    
    df["EMA_200"] = calc_ema(df["Close"], 200)
    df["EMA_50"] = calc_ema(df["Close"], 50)
    df["ADX"] = calc_adx(df, 14)
    df["RSI"] = calc_rsi(df["Close"], 14)
    df["ATR"] = calc_atr(df, 14)
    df["Volume_SMA"] = df["Volume"].rolling(20).mean()
    
    df = df.dropna()
    print(f"[OK] Date pregatite: {len(df)} lumanari M15 valide")
    
    bt = Backtest(df, GoldHTFPullbackSniper, cash=ACCOUNT_SIZE, commission=0.0003, exclusive_orders=True, trade_on_close=False)
    print("[OK] Se ruleaza simularea (SMOKE TEST MODE - conditii relaxate)...\n")
    stats = bt.run()
    
    print("=" * 70)
    print("REZULTATE BACKTEST")
    print("=" * 70)
    print(f"Total Trades:        {stats['# Trades']}")
    print(f"Win Rate:            {stats['Win Rate [%]']:.2f}%")
    print(f"Profit Factor:       {stats['Profit Factor']:.2f}")
    
    max_dd_pct = stats['Max. Drawdown [%]']
    max_dd_dollars = (abs(max_dd_pct) / 100.0) * ACCOUNT_SIZE
    
    print(f"Max Drawdown [%]:    {max_dd_pct:.2f}%")
    print(f"Max Drawdown [$]:    ${max_dd_dollars:.2f}")
    print(f"Return [%]:          {stats['Return [%]']:.2f}%")
    print("=" * 70)
    
    daily_check = "PASS" if max_dd_dollars <= 280.0 else "FAIL"
    overall_check = "PASS" if max_dd_dollars <= 1000.0 else "FAIL"
    
    print("\nFTMO COMPLIANCE CHECK:")
    print(f"Daily Loss Limit ($300): Soft Stop la $280 -> {daily_check}")
    print(f"Overall Loss Limit ($1000): {overall_check}")
    print("=" * 70)
    print("\n✅ PIPELINE VALIDAT CU SUCCES! Acum poti exporta logica in VectorBT local pentru optimizare.")
