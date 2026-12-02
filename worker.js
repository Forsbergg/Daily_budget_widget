// Daily Budget backend: Cloudflare Worker
// Secrets required: APP_ID, PRIVATE_KEY, ACCOUNT_UID, API_TOKEN
// KV binding required: BUDGET_KV
// Optional secret: BALANCE_TYPE (e.g. ITAV, CLAV, XPCD, CLBD) to force a balance type

const API = "https://api.enablebanking.com";
const CACHE_KEY = "balance";
const TTL_MS = 6 * 60 * 60 * 1000;          // normal cache: 6 hours (max ~4 bank calls/day)
const REFRESH_MIN_AGE_MS = 60 * 60 * 1000;  // manual refresh allowed if cache is older than 1 hour
const TYPE_PREFERENCE = ["ITAV", "CLAV", "XPCD", "ITBD", "CLBD", "OPAV", "OPBD"];

const enc = new TextEncoder();

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function b64url(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makeJwt(env) {
  const pem = env.PRIVATE_KEY.replace(/\\n/g, "\n");
  const b64 = pem
    .replace(/-----BEGIN [A-Z ]+-----/, "")
    .replace(/-----END [A-Z ]+-----/, "")
    .replace(/\s+/g, "");
  const der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const now = Math.floor(Date.now() / 1000);
  const header = { typ: "JWT", alg: "RS256", kid: env.APP_ID };
  const payload = { iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 };
  const input =
    b64url(enc.encode(JSON.stringify(header))) + "." + b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(input));
  return input + "." + b64url(sig);
}

async function fetchBalances(env) {
  const jwt = await makeJwt(env);
  const r = await fetch(`${API}/accounts/${env.ACCOUNT_UID}/balances`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  if (!r.ok) {
    const err = new Error("upstream " + r.status);
    err.status = r.status;
    err.body = (await r.text()).slice(0, 300);
    throw err;
  }
  const data = await r.json();
  return data.balances || [];
}

function pickBalance(list, env) {
  const prefs = env.BALANCE_TYPE ? [env.BALANCE_TYPE, ...TYPE_PREFERENCE] : TYPE_PREFERENCE;
  let chosen = null;
  for (const t of prefs) {
    chosen = list.find((b) => b.balance_type === t);
    if (chosen) break;
  }
  if (!chosen) chosen = list[0];
  if (!chosen) throw new Error("no balances returned");
  return {
    balance: parseFloat(chosen.balance_amount.amount),
    currency: chosen.balance_amount.currency,
    type: chosen.balance_type,
    updated: new Date().toISOString(),
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const auth = request.headers.get("Authorization") || "";
    if (!env.API_TOKEN || auth !== `Bearer ${env.API_TOKEN}`) {
      return json({ error: "unauthorized" }, 401);
    }

    // Debug: shows all balance types the bank returns (so you can pick the right one)
    if (url.pathname === "/balances") {
      try {
        return json({ balances: await fetchBalances(env) });
      } catch (e) {
        return json({ error: "upstream", status: e.status, detail: e.body || String(e) }, 502);
      }
    }

    const cached = await env.BUDGET_KV.get(CACHE_KEY, "json");
    const age = cached ? Date.now() - Date.parse(cached.updated) : Infinity;
    const wantRefresh = url.searchParams.get("refresh") === "1";
    const maxAge = wantRefresh ? REFRESH_MIN_AGE_MS : TTL_MS;

    if (cached && age < maxAge) {
      return json({ ...cached, cached: true });
    }

    try {
      const result = pickBalance(await fetchBalances(env), env);
      await env.BUDGET_KV.put(CACHE_KEY, JSON.stringify(result));
      return json(result);
    } catch (e) {
      const reconnect = e.status === 401 || e.status === 403 || e.status === 422;
      const code = reconnect ? "reconnect" : "upstream";
      if (cached) return json({ ...cached, stale: true, error: code });
      return json({ error: code, status: e.status, detail: e.body || String(e) }, 502);
    }
  },
};
