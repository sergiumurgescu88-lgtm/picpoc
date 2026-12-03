import os
import sys
from dotenv import load_dotenv
from twisted.internet import reactor
from ctrader_open_api import Client, EndPoints, TcpProtocol
from ctrader_open_api.messages.OpenApiMessages_pb2 import (
    ProtoOAApplicationAuthReq, ProtoOAAccountAuthReq, ProtoOAErrorRes
)

load_dotenv("/var/www/societybot.online/backend/.env")

CLIENT_ID = os.getenv("CT_CLIENT_ID")
CLIENT_SECRET = os.getenv("CT_CLIENT_SECRET")
ACCESS_TOKEN = os.getenv("CT_ACCESS_TOKEN")
ACCOUNT_ID = int(os.getenv("CT_ACCOUNT_ID"))

print(f"[*] Conectare la DEMO Pepperstone (Cont: {ACCOUNT_ID})...")

client = Client(EndPoints.PROTOBUF_DEMO_HOST, EndPoints.PROTOBUF_PORT, TcpProtocol)

def on_connected(c):
    print("[OK] TCP Conectat. Autentificare aplicație...")
    app_req = ProtoOAApplicationAuthReq()
    app_req.clientId = CLIENT_ID
    app_req.clientSecret = CLIENT_SECRET
    c.send(app_req)

def on_message_received(c, message):
    if message.payloadType == 1: # App Auth Res
        print("[OK] Aplicație autentificată. Autentificare cont...")
        acc_req = ProtoOAAccountAuthReq()
        acc_req.ctidTraderAccountId = ACCOUNT_ID
        acc_req.accessToken = ACCESS_TOKEN
        c.send(acc_req)
    elif message.payloadType == 3: # Account Auth Res
        print(f"✅ SUCCES! Contul {ACCOUNT_ID} autentificat cu succes.")
        print("[INFO] Conexiune validă. Strategia va folosi volum STRICT 0.01 per trade.")
        if reactor.running: reactor.stop()
    elif message.payloadType == 29: # Error
        err = ProtoOAErrorRes()
        message.Parse(err)
        print(f"❌ EROARE: {err.description}")
        if reactor.running: reactor.stop()

def on_disconnected(c, reason):
    print(f"[!] Deconectat: {reason.value}")
    if reactor.running: reactor.stop()

client.setConnectedCallback(on_connected)
client.setDisconnectedCallback(on_disconnected)
client.setMessageReceivedCallback(on_message_received)

client.startService()
reactor.callLater(15, lambda: reactor.stop() if reactor.running else None)
reactor.run()
