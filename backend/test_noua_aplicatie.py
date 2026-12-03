import os
import sys
from dotenv import load_dotenv
from twisted.internet import reactor
from twisted.python import log
from ctrader_open_api import Client, EndPoints, TcpProtocol
from ctrader_open_api.messages.OpenApiMessages_pb2 import ProtoOAApplicationAuthReq

log.startLogging(sys.stdout)
load_dotenv("/var/www/societybot.online/backend/.env")

CLIENT_ID = os.getenv("CT_CLIENT_ID")
CLIENT_SECRET = os.getenv("CT_CLIENT_SECRET")

print("\n" + "="*60)
print("TEST CONEXIUNE: G4Trade Bot Live (Sergiu Murgescu)")
print("="*60 + "\n")

# Testăm pe DEMO pentru a valida credențialele și conexiunea de rețea
client = Client(EndPoints.PROTOBUF_DEMO_HOST, EndPoints.PROTOBUF_PORT, TcpProtocol)

def on_connected(c):
    print("\n[OK] TCP Conectat. Trimitere cerere de autentificare...")
    app_req = ProtoOAApplicationAuthReq()
    app_req.clientId = CLIENT_ID
    app_req.clientSecret = CLIENT_SECRET
    c.send(app_req)

def on_message_received(c, message):
    if message.payloadType == 1:
        print("\n✅ SUCCES! Aplicația este AUTENTIFICATĂ cu succes pe DEMO.")
        print("[INFO] Credențialele sunt valide și rețeaua Frankfurt -> cTrader funcționează.")
        if reactor.running: reactor.stop()
    elif message.payloadType == 29:
        from ctrader_open_api.messages.OpenApiMessages_pb2 import ProtoOAErrorRes
        err = ProtoOAErrorRes()
        message.Parse(err)
        print("\n❌ EROARE API:", err.description)
        if reactor.running: reactor.stop()

def on_disconnected(c, reason):
    print("\n[INFO] Conexiune închisă:", reason.value)
    if reactor.running: reactor.stop()

client.setConnectedCallback(on_connected)
client.setDisconnectedCallback(on_disconnected)
client.setMessageReceivedCallback(on_message_received)

client.startService()
reactor.callLater(10, lambda: reactor.stop() if reactor.running else None)
reactor.run()
