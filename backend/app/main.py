from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware
import json
import asyncio
from app.agents.orchestrator import orchestrator

app = FastAPI(title="SocietyBot AM TEAM TRINITY Core")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

live_logs = []
connected_clients = set()

@app.on_event("startup")
async def startup_event():
    await orchestrator.load_data()
    # Pornim un task în fundal care evaluează piața la fiecare 15 secunde (pentru demo)
    asyncio.create_task(background_evaluation_loop())

async def background_evaluation_loop():
    while True:
        await asyncio.sleep(15) # Simulează verificarea la fiecare 15 secunde
        result = await orchestrator.evaluate_latest()
        if result:
            live_logs.append(result)
            if len(live_logs) > 100:
                live_logs.pop(0)
            
            # Difuzăm către toți clienții WebSocket conectați
            if connected_clients:
                message = json.dumps({"type": "new_log", "data": result})
                for client in connected_clients:
                    try:
                        await client.send_text(message)
                    except:
                        pass

@app.get("/")
def read_root():
    return {"status": "AM TEAM TRINITY Core Active", "domain": "societybot.online", "agents": "Titan V44 Online"}

@app.websocket("/ws/feed")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    connected_clients.add(websocket)
    try:
        # Trimitem istoricul recent la conectare
        await websocket.send_text(json.dumps({"type": "history", "data": live_logs[-50:]}))
        while True:
            await websocket.receive_text() # Menține conexiunea deschisă
    except Exception:
        pass
    finally:
        connected_clients.remove(websocket)
