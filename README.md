# 🏆 AurumDesk - Institutional XAU/USD Trading Terminal

**Proiect:** PicPoC (Proof of Concept)  
**Data ultimei actualizări stabile:** 30 Noiembrie 2026  
**Autor:** sergiu021188  

## 📌 Despre Proiect
AurumDesk este un terminal de trading instituțional live, construit pentru analiza și execuția pe **XAU/USD (Gold)**. Dashboard-ul oferă o vizualizare completă a pieței, semnale generate algoritmic și un sistem robust de management al riscului, optimizat pentru un cont live propriu de **0,000**.

## ⚙️ Configurația Strategiei Live (Validată)
- **Instrument:** XAU/USD (M15)
- **Capital Cont Live:** 0,000 USD
- **Risc per Trade:** 1% (00)
- **Lotaj Minim:** 0.04 (pentru a susține structura de 4 Take Profit-uri)
- **Strategie:** UTBot Alerts (Key=3) + Chandelier Exit (Mult=2)

### 📊 Performanță Backtest (212 zile)
- **Profit Factor:** 3.19 (Țintă > 3.0 atinsă)
- **Win Rate:** 64.3% (81 Câștiguri / 45 Pierderi)
- **Total Trade-uri:** 126 (Calitate > Cantitate)
- **Max Drawdown:** -95.00 (-8.95% din capitalul de risc)

## 🚀 Funcționalități Cheie
1. **Terminal Live:** Grafic instituțional cu EMA, Bollinger Bands, RSI și flux WebSocket live.
2. **Analiză Tehnică Detaliată:** Confluență multi-timeframe, Smart Money Concepts (BOS, CHoCH, FVG).
3. **Rezoluție Semnale:** Urmărire automată a TP1-TP4 și Trailing Stop dinamic.
4. **Backtest & Performanță:** Panou dedicat cu evoluție lunară și metrici de risc.
5. **Jurnal & Risc:** Calculator de lotaj integrat.

## 🛠️ Stack Tehnologic
- **Backend:** Node.js, TypeScript, Express, WebSocket
- **Frontend:** React, Vite, Tailwind CSS, Recharts
- **Date:** Twelve Data API, Binance API, COT Data, Finnhub
- **Deployment:** Ubuntu VPS, Nginx, PM2

## 🔒 Securitate
- Nu faceți commit la fișierul .env cu cheile API reale.
- Token-urile de acces trebuie regenerate periodic.

---
*Disclaimer: Acest software este furnizat în scop informativ și educațional.*
