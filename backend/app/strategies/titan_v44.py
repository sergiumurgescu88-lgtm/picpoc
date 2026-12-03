import pandas as pd
import numpy as np
from datetime import timedelta

class TitanV44Agent:
    def __init__(self, min_score=70, cooldown_minutes=15):
        self.min_score = min_score
        self.cooldown_seconds = cooldown_minutes * 60
        self.last_trade_time = None

    def calculate_indicators(self, df):
        # 1. EMA 50
        df["ema_50"] = df["Close"].ewm(span=50, adjust=False).mean()
        
        # 2. ATR
        high_low = df["High"] - df["Low"]
        high_close = np.abs(df["High"] - df["Close"].shift())
        low_close = np.abs(df["Low"] - df["Close"].shift())
        ranges = pd.concat([high_low, high_close, low_close], axis=1)
        true_range = np.max(ranges, axis=1)
        df["atr"] = true_range.rolling(14).mean()
        
        # 3. ADX (Calcul real, nu random)
        plus_dm = df["High"].diff()
        plus_dm[plus_dm < 0] = 0
        minus_dm = -df["Low"].diff()
        minus_dm[minus_dm < 0] = 0
        tr = pd.concat([df["High"] - df["Low"], (df["High"] - df["Close"].shift()).abs(), (df["Low"] - df["Close"].shift()).abs()], axis=1).max(axis=1)
        atr_14 = tr.rolling(14).mean()
        pdi = 100 * (plus_dm.rolling(14).mean() / atr_14)
        mdi = 100 * (minus_dm.rolling(14).mean() / atr_14)
        dx = 100 * (pdi - mdi).abs() / (pdi + mdi)
        df["adx"] = dx.rolling(14).mean()

        # 4. PDVA (Value Area) - ultimele 96 de perioade (24h), cu shift(1) pentru a evita look-ahead
        df["val"] = df["Low"].rolling(96).min().shift(1)
        df["vah"] = df["High"].rolling(96).max().shift(1)
        df["poc"] = (df["val"] + df["vah"]) / 2
        
        # 5. Whale Detection (candle range > 1.5 * avg range)
        candle_range = df["High"] - df["Low"]
        avg_range = (df["High"].rolling(20).mean() - df["Low"].rolling(20).mean())
        df["whale"] = candle_range > (avg_range * 1.5)
        
        return df.dropna()

    def evaluate_signal(self, row, current_time):
        # Verificare Cooldown
        if self.last_trade_time is not None:
            time_diff = (current_time - self.last_trade_time).total_seconds()
            if time_diff < self.cooldown_seconds:
                return None, "Cooldown activ"

        score = 0
        adx_val = row["adx"]
        if adx_val > 25: score += 30
        elif adx_val > 20: score += 15

        if row["whale"]: score += 20

        # Multi-TF Alignment
        if row["Close"] > row["ema_50"] * 1.001 or row["Close"] < row["ema_50"] * 0.999:
            score += 20

        # PDVA Re-entry
        tolerance = 0.005
        near_val = abs(row["Close"] - row["val"]) / row["val"] <= tolerance if pd.notna(row["val"]) and row["val"] > 0 else False
        near_vah = abs(row["High"] - row["vah"]) / row["vah"] <= tolerance if pd.notna(row["vah"]) and row["vah"] > 0 else False
        if near_val or near_vah: score += 30

        if score >= self.min_score:
            trend_up = row["Close"] > row["ema_50"]
            trend_down = row["Close"] < row["ema_50"]

            direction = None
            if trend_up and near_val:
                direction = "BUY"
            elif trend_down and near_vah:
                direction = "SELL"

            if direction:
                self.last_trade_time = current_time
                return direction, f"Semnal {direction} generat cu Scor: {score}/100 | Whale: {row["whale"]}"
        
        return None, f"Scor insuficient: {score}/100"
