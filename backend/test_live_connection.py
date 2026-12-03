import os
import sys
from dotenv import load_dotenv
from twisted.internet import reactor
from twisted.python import log
from ctrader_open_api import Client, EndPoints, TcpProtocol
from ctrader_open_api.messages.OpenApiMessages_pb2 import (
    ProtoOAApplicationAuthReq, ProtoOAAccountAuthReq, ProtoOAErrorRes
)

# Activăm logarea detaliată Twisted pentru a vedea handshake-ul TLS și erorile de rețea
log.startLogging(sys.stdout)

load_dotenv("/var/www/societybot.online/backend/.env")

CLIENT_ID = os.getenv("CT_CLIENT_ID")
CLIENT_SECRET = os.getenv("CT_CLIENT_SECRET")
ACCESS_TOKEN = os.getenv("CT_ACCESS_TOKEN")
ACCOUNT_ID = int(os.getenv("CT_ACCOUNT_ID"))

print("\n" + "="*60)
print("TEST CONEXIUNE cTrader LIVE (Verbose Mode)")
print("Account ID:", ACCOUNT_ID)
print("="*60 + "\n")

client = Client(EndPoints.PROTOBUF_LIVE_HOST, EndPoints.PROTOBUF_PORT, TcpProtocol)

def on_connected(c):
    print("\n[OK] TCP Conectat. Trimitere ProtoOAApplicationAuthReq...")
    app_req = ProtoOAApplicationAuthReq()
    app_req.clientId = CLIENT_ID
    app_req.clientSecret = CLIENT_SECRET
    c.send(app_req)

def on_message_received(c, message):
    payload_type = message.payloadType
    if payload_type == 1:
        print("\n[OK] ProtoOAApplicationAuthRes primit. Trimitere ProtoOAAccountAuthReq...")
        acc_req = ProtoOAAccountAuthReq()
        acc_req.ctidTraderAccountId = ACCOUNT_ID
        acc_req.accessToken = ACCESS_TOKEN
        c.send(acc_req)
    elif payload_type == 3:
        print("\n[SUCCESS] Contul", ACCOUNT_ID, "autentificat cu succes!")
        if reactor.running: reactor.stop()
    elif payload_type == 29:
        err = ProtoOAErrorRes()
        message.Parse(err)
        print("\n[ERROR] Eroare API:", err.description)
        if reactor.running: reactor.stop()

def on_disconnected(c, reason):
    print("\n[INFO] Conexiune închisă. Motiv:", reason.value)
    if reactor.running: reactor.stop()

client.setConnectedCallback(on_connected)
client.setDisconnectedCallback(on_disconnected)
client.setMessageReceivedCallback(on_message_received)

print("[*] Pornire serviciu Twisted...")
client.startService()

def timeout_callback():
    if reactor.running:
        print("\n[WARNING] Timeout 15s: Serverul nu a răspuns la cererea de autentificare.")
        reactor.stop()

reactor.callLater(15, timeout_callback)
reactor.run()
