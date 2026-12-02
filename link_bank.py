"""
One-time bank linking for the Daily Budget widget (Enable Banking API).

Setup:
  pip3 install pyjwt cryptography requests
  Put your downloaded .pem key next to this file, fill in the two values below,
  then run:  python3 link_bank.py
"""
import json
import time
import uuid
import urllib.parse
from datetime import datetime, timedelta, timezone

import jwt
import requests

# ---------- FILL THESE IN ----------
APP_ID = "PASTE_YOUR_APPLICATION_ID"
KEY_FILE = "PASTE_NAME_OF_YOUR_KEY.pem"
REDIRECT_URL = "https://localhost/callback"  # must match your app's allowed redirect URL
CONSENT_DAYS = 90
# -----------------------------------

API = "https://api.enablebanking.com"


def make_headers():
    now = int(time.time())
    with open(KEY_FILE, "r") as f:
        key = f.read()
    token = jwt.encode(
        {"iss": "enablebanking.com", "aud": "api.enablebanking.com", "iat": now, "exp": now + 3600},
        key,
        algorithm="RS256",
        headers={"typ": "JWT", "kid": APP_ID},
    )
    return {"Authorization": f"Bearer {token}"}


def check(r):
    if not r.ok:
        print("Request failed:", r.status_code)
        print(r.text)
        raise SystemExit(1)
    return r.json()


headers = make_headers()

# 1. Find Danske Bank in Sweden
data = check(requests.get(f"{API}/aspsps", params={"country": "SE"}, headers=headers))
banks = [b for b in data["aspsps"] if "danske" in b["name"].lower()]
if not banks:
    print("No Danske Bank found for SE.")
    raise SystemExit(1)

for i, b in enumerate(banks):
    print(f"[{i}] {b['name']} ({', '.join(b.get('psu_types', []))})")
choice = 0 if len(banks) == 1 else int(input("Pick the number for your bank: "))
bank = banks[choice]

# 2. Start authorization
state = str(uuid.uuid4())
valid_until = (datetime.now(timezone.utc) + timedelta(days=CONSENT_DAYS)).isoformat()
body = {
    "access": {"valid_until": valid_until},
    "aspsp": {"name": bank["name"], "country": "SE"},
    "state": state,
    "redirect_url": REDIRECT_URL,
    "psu_type": "personal",
}
auth = check(requests.post(f"{API}/auth", json=body, headers=headers))

print("\n1) Open this link in your browser and log in with BankID:\n")
print(auth["url"])
print(
    "\n2) After approving, your browser will try to open the redirect address and show an\n"
    "   error page. That's expected. Copy the FULL address from the address bar and paste it here.\n"
)
redirected = input("Pasted address: ").strip()

params = urllib.parse.parse_qs(urllib.parse.urlparse(redirected).query)
if params.get("state", [None])[0] != state:
    print("State mismatch. Start again.")
    raise SystemExit(1)
code = params.get("code", [None])[0]
if not code:
    print("No code found in that address.", params)
    raise SystemExit(1)

# 3. Exchange the code for a session (codes are single-use and short-lived)
session = check(requests.post(f"{API}/sessions", json={"code": code}, headers=make_headers()))

print("\nLinked accounts:")
for a in session.get("accounts", []):
    ident = a.get("account_id", {}) or {}
    print(f"  uid: {a['uid']}")
    print(f"  name: {a.get('name')}  details: {a.get('details')}  currency: {a.get('currency')}")
    print(f"  iban: {ident.get('iban')}\n")

with open("link_result.json", "w") as f:
    json.dump(
        {"session_id": session.get("session_id"), "accounts": session.get("accounts"), "valid_until": valid_until},
        f,
        indent=2,
    )
print("Saved link_result.json. Consent valid until:", valid_until)
