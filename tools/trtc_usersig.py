#!/usr/bin/env python3
"""Tencent RTC (TRTC) UserSig for development, signed OFF the device.

The SDKSecretKey stays in config/trtc_secrets.json (git-ignored) on this machine; the app only ever receives
UserSigs. Production apps sign on their own server (Tencent's `TLSSigAPIv2`).

  python3 tools/trtc_usersig.py --room 1001            # writes the SDKAppID, room and host/viewer UserSigs into config/local.json
  python3 tools/trtc_usersig.py --serve --port 4000     # LAN UserSig server: POST {"userId", "expireSeconds"?} -> {"userSig"}

Algorithm: TLS.ver 2.0 JSON, HMAC-SHA256 over "TLS.identifier/sdkappid/time/expire", zlib, base64 with + / = -> * - _.
"""
import argparse, base64, hashlib, hmac, json, re, sys, time, zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SECRETS = ROOT / "config" / "trtc_secrets.json"
LOCAL = ROOT / "config" / "local.json"
USER_ID = re.compile(r"^[A-Za-z0-9_-]{1,32}$")


def gen_user_sig(sdk_app_id, secret_key, user_id, expire=86400 * 7, now=None):
    if not USER_ID.match(user_id):
        raise ValueError("userId must be 1-32 letters, digits, underscores or hyphens")
    now = int(now if now is not None else time.time())
    content = f"TLS.identifier:{user_id}\nTLS.sdkappid:{sdk_app_id}\nTLS.time:{now}\nTLS.expire:{expire}\n"
    sig = base64.b64encode(hmac.new(secret_key.encode(), content.encode(), hashlib.sha256).digest()).decode()
    doc = {"TLS.ver": "2.0", "TLS.identifier": user_id, "TLS.sdkappid": sdk_app_id,
           "TLS.expire": expire, "TLS.time": now, "TLS.sig": sig}
    packed = zlib.compress(json.dumps(doc, separators=(",", ":")).encode())
    return base64.b64encode(packed).decode().replace("+", "*").replace("/", "-").replace("=", "_")


def decode_user_sig(user_sig):
    """The claims inside a UserSig (without checking the signature, which only Tencent can)."""
    raw = base64.b64decode(user_sig.replace("*", "+").replace("-", "/").replace("_", "="))
    return json.loads(zlib.decompress(raw))


def load_secrets():
    if not SECRETS.exists():
        sys.exit(f"Missing {SECRETS.relative_to(ROOT)}; copy config/trtc_secrets.example.json and fill it.")
    data = json.loads(SECRETS.read_text())
    app_id, secret = int(data.get("TRTC_SDK_APP_ID") or 0), str(data.get("TRTC_SDK_SECRET_KEY") or "").strip()
    if not app_id or not secret or "PASTE" in secret:
        sys.exit("TRTC_SDK_APP_ID / TRTC_SDK_SECRET_KEY are not set in config/trtc_secrets.json")
    return app_id, secret


def write_local(room, host_id, viewer_id, expire):
    app_id, secret = load_secrets()
    local = json.loads(LOCAL.read_text()) if LOCAL.exists() else {}
    local.update({
        "TRTC_SDK_APP_ID": str(app_id), "TRTC_ROOM_ID": str(room),
        "TRTC_HOST_USER_ID": host_id, "TRTC_HOST_USER_SIG": gen_user_sig(app_id, secret, host_id, expire),
        "TRTC_VIEWER_USER_ID": viewer_id, "TRTC_VIEWER_USER_SIG": gen_user_sig(app_id, secret, viewer_id, expire),
    })
    LOCAL.write_text(json.dumps(local, indent=2) + "\n")
    print(f"Wrote config/local.json (SDKAppID {app_id}, room {room}, valid {expire // 3600} h).")


def serve(port):
    app_id, secret = load_secrets()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                sig = gen_user_sig(app_id, secret, str(body.get("userId", "")), int(body.get("expireSeconds", 86400)))
                payload, status = {"userSig": sig, "sdkAppId": app_id}, 200
            except Exception as e:  # noqa: BLE001
                payload, status = {"error": str(e)}, 400
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    print(f"UserSig server on http://0.0.0.0:{port} (development only: no authentication)")
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--room", default="1001")
    ap.add_argument("--host-id", default="host_nosmai")
    ap.add_argument("--viewer-id", default="viewer_nosmai")
    ap.add_argument("--expire", type=int, default=86400, help="seconds, default 24 h")
    ap.add_argument("--serve", action="store_true")
    ap.add_argument("--port", type=int, default=4000)
    a = ap.parse_args()
    serve(a.port) if a.serve else write_local(a.room, a.host_id, a.viewer_id, a.expire)
