import asyncio
import pandas as pd
from datetime import datetime, timezone
from app.strategies.titan_v44 import TitanV44Agent

class TrinityOrchestrator:
    def __init__(self):
        self.agent = TitanV44Agent(min_score=70, cooldown_minutes=15)
        self.df = None
        self.is_running = False

    async def load_data(self):
        # În producție, aici vom prelua date live de la broker/API
        # Pentru test, încărcăm istoricul
        try:
            self.df = pd.read_csv("/var/www/societybot.online/backend/data/XAUUSD_M15.csv")
            self.df.columns = [c.lower().strip() for c in self.df.columns]
            time_cols = [c for c in self.df.columns if "time" in c or "date" in c]
            if time_cols:
                self.df[time_cols[0]] = pd.to_datetime(self.df[time_cols[0]])
                self.df = self.df.set_index(time_cols[0])
            self.df = self.df.rename(columns={"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"})
            self.df = self.agent.calculate_indicators(self.df)
            print("[OK] Date încărcate și indicatori calculați.")
        except Exception as e:
            print(f"[ERROR] Nu s-au putut încărca datele: {e}")

    async def evaluate_latest(self):
        if self.df is None or len(self.df) < 100:
            return None
        
        # Evaluăm ultima lumânare disponibilă
        row = self.df.iloc[-1]
        current_time = row.name if hasattr(row, "name") else datetime.now(timezone.utc)
        
        direction, message = self.agent.evaluate_signal(row, current_time)
        
        if direction:
            log_entry = {
                "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "level": "TRADE",
                "botName": "TITAN V44",
                "domain": "amx.today",
                "message": f"{message} | Preț: {row[Close]:.2f}"
            }
            return log_entry
        
        # Log de scor insuficient (pentru a popula terminalul live, ca în demo)
        score = 0 # Simplificat pentru demo, în realitate ar veni din agent
        return {
            "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
            "level": "INFO",
            "botName": "AM Core",
            "domain": "amx.today",
            "message": f"SCOR {score}/100 | Whale: NU | ⚠️ Scor insuficient: {score}/100 (Minim necesar: 70)"
        }

# Instanță globală pentru a fi apelată de FastAPI
orchestrator = TrinityOrchestrator()
