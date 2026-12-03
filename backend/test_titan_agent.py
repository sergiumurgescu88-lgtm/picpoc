import sys
sys.path.append("/var/www/societybot.online/backend")
from app.strategies.titan_v44 import TitanV44Agent
import pandas as pd

print("🚀 Testare Agent Titan V44 pe societybot.online...")

# Încărcăm datele CSV reale de pe VPS (dacă nu există, le copiem de pe celălalt VPS)
csv_path = "/var/www/societybot.online/backend/data/XAUUSD_M15.csv"
try:
    df = pd.read_csv(csv_path)
except FileNotFoundError:
    print("⚠️ Fișierul CSV nu există încă pe acest VPS. Îl copiem de pe VPS-ul vechi...")
    # Comanda de copiere va fi rulată manual de tine dacă e nevoie, dar pentru test vom crea un mock
    print("Te rog să copiezi fișierul /root/ctrader_XAUUSD_M15_final.csv de pe vechiul VPS în /var/www/societybot.online/backend/data/XAUUSD_M15.csv")
    sys.exit(1)

# Curățare coloane
df.columns = [c.lower().strip() for c in df.columns]
time_cols = [c for c in df.columns if "time" in c or "date" in c]
if time_cols:
    df[time_cols[0]] = pd.to_datetime(df[time_cols[0]])
    df = df.set_index(time_cols[0])

df = df.rename(columns={"open": "Open", "high": "High", "low": "Low", "close": "Close", "volume": "Volume"})

# Inițializare Agent
agent = TitanV44Agent(min_score=70, cooldown_minutes=15)

print("[1/2] Calculare indicatori reali (ADX, ATR, PDVA, Whale)...")
df_processed = agent.calculate_indicators(df)
print(f"[OK] Date procesate: {len(df_processed)} lumânari valide")

print("[2/2] Evaluare semnale pe istoric...")
signals = []
for i in range(100, len(df_processed)):
    row = df_processed.iloc[i]
    current_time = row.name if hasattr(row, "name") else pd.to_datetime(row["datetime"])
    
    direction, message = agent.evaluate_signal(row, current_time)
    if direction:
        signals.append({"time": current_time, "direction": direction, "message": message})

print("\n" + "="*60)
print("REZULTATE EVALUARE AGENT TITAN V44")
print("="*60)
print(f"Total semnale generate: {len(signals)}")
if len(signals) > 0:
    print(f"Primul semnal: {signals[0][time]} -> {signals[0][message]}")
    print(f"Ultimul semnal: {signals[-1][time]} -> {signals[-1][message]}")
else:
    print("⚠️ Nu au fost generate semnale. Condițiile sunt prea stricte pentru acest set de date.")
print("="*60)
