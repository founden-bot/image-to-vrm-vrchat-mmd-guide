#!/usr/bin/env python3
"""
Almighty 3D REST API & Keyless HTTP 402 Quickstart (Python 3 stdlib only, zero pip deps).

Usage:
  python3 examples/api_quickstart.py probe-402
  ALMIGHTY_API_KEY=alm_... python3 examples/api_quickstart.py balance
  ALMIGHTY_API_KEY=alm_... python3 examples/api_quickstart.py generate "low-poly wooden treasure chest"
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE = "https://almighty.you"
API_KEY = os.environ.get("ALMIGHTY_API_KEY", "")
CMD = sys.argv[1] if len(sys.argv) > 1 else "probe-402"
ARG = sys.argv[2] if len(sys.argv) > 2 else "stylized medieval iron lantern with warm brass trim"


def req(method, path, payload=None, auth=False):
    headers = {"Content-Type": "application/json", "User-Agent": "almighty-api-quickstart/1.0"}
    if auth:
        if not API_KEY:
            raise SystemExit("Set ALMIGHTY_API_KEY (https://almighty.you/app/api)")
        headers["Authorization"] = f"Bearer {API_KEY}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    r = urllib.request.Request(f"{BASE}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            return resp.status, dict(resp.headers), json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        return e.code, dict(e.headers), json.loads(body) if body.startswith("{") else {"raw": body}


if CMD == "probe-402":
    status, headers, body = req("POST", "/api/v1/generate-3d", {"prompt": ARG}, auth=False)
    print("HTTP status:", status)
    print("WWW-Authenticate:", headers.get("WWW-Authenticate") or headers.get("www-authenticate"))
    print(json.dumps(body, indent=2))
elif CMD == "balance":
    status, _, body = req("GET", "/api/v1/account", auth=True)
    print("HTTP status:", status)
    print(json.dumps(body, indent=2))
elif CMD == "generate":
    status, _, body = req("POST", "/api/v1/generate-3d", {"prompt": ARG}, auth=True)
    print("HTTP status:", status)
    print(json.dumps(body, indent=2))
else:
    raise SystemExit("Use: probe-402 | balance | generate")
