import pandas as pd
import numpy as np
from datetime import timedelta

class SneakyPivotStrategy:
    def __init__(self, start_balance=500.0):
        self.start_balance = start_balance
        self.balance = start_balance
        self.fixed_sl = 2.0
        self.fixed_tp = 5.0
        self.fixed_tol = 1.5
        self.max_consecutive_losses = 3
        self.cooldown_mins = 30
        self.session_start = 8
        self.session_end = 22
        self.total_cost_usd = 0.31
        
        self.lot_steps = [
            (0.01, 0), (0.03, 600), (0.05, 1200), (0.15, 2500),
            (0.20, 4000), (0.40, 6500), (0.50, 8500), (0.70, 12000)
        ]

    def get_lot(self, balance):
        for lot, threshold in reversed(self.lot_steps):
            if balance >= threshold:
                return lot
        return 0.01

    def run_backtest(self, df):
        # FIX: reset_index() transformă DatetimeIndex în coloană
        df = df.reset_index()
        df.columns = [c.lower() if isinstance(c, str) else c for c in df.columns]
        
        if "datetime" in df.columns:
            df["datetime"] = pd.to_datetime(df["datetime"])
        elif "timestamp" in df.columns:
            df["datetime"] = pd.to_datetime(df["timestamp"])
        
        # 1. Range 24h (96 lumânări M15) - CRITIC: folosim shift(1) pentru a evita look-ahead
        df["prev_range_high"] = df["high"].rolling(96).max().shift(1)
        df["prev_range_low"] = df["low"].rolling(96).min().shift(1)
        
        # 2. Swing 10 zile (960 lumânări M15)
        df["prev_swing_high"] = df["high"].rolling(960).max().shift(1)
        df["prev_swing_low"] = df["low"].rolling(960).min().shift(1)
        
        df = df.dropna().reset_index(drop=True)
        
        consecutive_losses = 0
        cooldown_until = None
        trades = []
        be_activations = 0
        
        for i in range(3, len(df) - 50):
            c1, c2, c3 = df.iloc[i], df.iloc[i-1], df.iloc[i-2]
            hour = c1["datetime"].hour
            
            if hour < self.session_start or hour >= self.session_end:
                continue
            if cooldown_until and c1["datetime"] < cooldown_until:
                continue
            if consecutive_losses >= self.max_consecutive_losses:
                consecutive_losses = 0
                cooldown_until = c1["datetime"] + timedelta(minutes=self.cooldown_mins)
                continue
                
            current_lot = self.get_lot(self.balance)
            
            # FIX CRITIC: Comparăm cu nivelurile STABILITE anterior (shift(1))
            touch_buy = (c1["low"] <= (c1["prev_range_low"] + self.fixed_tol)) or (c1["low"] <= (c1["prev_swing_low"] + self.fixed_tol))
            touch_sell = (c1["high"] >= (c1["prev_range_high"] - self.fixed_tol)) or (c1["high"] >= (c1["prev_swing_high"] - self.fixed_tol))
            
            is_buy_pattern = (c3["close"] < c3["open"]) and (c2["close"] > c2["open"]) and (c1["close"] > c1["open"])
            is_sell_pattern = (c3["close"] > c3["open"]) and (c2["close"] < c2["open"]) and (c1["close"] < c1["open"])
            
            if not ((touch_buy and is_buy_pattern) or (touch_sell and is_sell_pattern)):
                continue
                
            entry_price = c1["close"]
            direction = 1 if (touch_buy and is_buy_pattern) else -1
            sl_price = entry_price - self.fixed_sl if direction == 1 else entry_price + self.fixed_sl
            tp_price = entry_price + self.fixed_tp if direction == 1 else entry_price - self.fixed_tp
            
            hit_sl, hit_tp, hit_be = False, False, False
            
            for j in range(i + 1, min(i + 50, len(df))):
                future = df.iloc[j]
                if direction == 1:
                    if not hit_be and future["high"] >= (entry_price + 1.5):
                        hit_be, sl_price = True, entry_price
                        be_activations += 1
                    if future["low"] <= sl_price: hit_sl = True; break
                    if future["high"] >= tp_price: hit_tp = True; break
                else:
                    if not hit_be and future["low"] <= (entry_price - 1.5):
                        hit_be, sl_price = True, entry_price
                        be_activations += 1
                    if future["high"] >= sl_price: hit_sl = True; break
                    if future["low"] <= tp_price: hit_tp = True; break
                    
            if hit_tp:
                profit = (self.fixed_tp * current_lot * 10.0) - self.total_cost_usd
                self.balance += profit
                consecutive_losses = 0
                trades.append({"type": "WIN", "profit": profit})
            elif hit_sl:
                loss = (self.fixed_sl * current_lot * 10.0) + self.total_cost_usd
                self.balance -= loss
                consecutive_losses += 1
                trades.append({"type": "LOSS", "profit": -loss})
                
        wins = sum(1 for t in trades if t["type"] == "WIN")
        total_trades = len(trades)
        win_rate = (wins / total_trades * 100) if total_trades > 0 else 0
        total_profit = sum(t["profit"] for t in trades)
        gross_profit = sum(t["profit"] for t in trades if t["profit"] > 0)
        gross_loss = abs(sum(t["profit"] for t in trades if t["profit"] < 0))
        profit_factor = gross_profit / gross_loss if gross_loss > 0 else 0
        
        return {
            "final_balance": round(self.balance, 2),
            "total_profit": round(total_profit, 2),
            "total_trades": total_trades,
            "win_rate": round(win_rate, 1),
            "profit_factor": round(profit_factor, 2),
            "be_activations": be_activations
        }
