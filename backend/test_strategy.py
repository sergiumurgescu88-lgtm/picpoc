import sys
sys.path.append("/var/www/societybot.online/backend")
from app.strategies.sneaky_pivot import SneakyPivotStrategy
import pandas as pd

print("Testare Strategie Sneaky Pivot in noua arhitectura...")
df = pd.read_parquet("/var/www/societybot.online/backend/data/XAUUSD_M15.parquet")
strategy = SneakyPivotStrategy(start_balance=500.0)
results = strategy.run_backtest(df)

print("\n" + "="*60)
print("REZULTATE BACKTEST (Arhitectura Noua)")
print("="*60)
for key, value in results.items():
    k = key.replace("_", " ").title()
    print(f"  {k}: {value}")
print("="*60)
