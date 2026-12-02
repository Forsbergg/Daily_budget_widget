// Daily Budget widget (bank-connected) for Scriptable
// Shows: money left in account / days until next salary
// Tap the widget to force a refresh.

// ---------- SETTINGS ----------
const WORKER_URL = "https://PASTE-YOUR-WORKER-URL.workers.dev";
const API_TOKEN = "PASTE_YOUR_API_TOKEN";   // keep private: don't share this script
const SALARY_DAY = 25;
const CURRENCY = "kr";
const LOCALE = "sv-SE";
// ------------------------------

const fm = FileManager.local();
const file = fm.joinPath(fm.documentsDirectory(), "daily_budget_bank.json");

function loadSaved() {
  try {
    if (fm.fileExists(file)) return JSON.parse(fm.readString(file));
  } catch (e) {}
  return null;
}

function save(data) {
  try {
    fm.writeString(file, JSON.stringify({ balance: data.balance, updated: data.updated }));
  } catch (e) {}
}

async function loadBalance(refresh) {
  try {
    const req = new Request(WORKER_URL + (refresh ? "?refresh=1" : ""));
    req.headers = { Authorization: "Bearer " + API_TOKEN };
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    const code = req.response.statusCode;
    if (code === 200 && typeof data.balance === "number") {
      save(data);
      return data; // may carry data.error === "reconnect" when the bank consent expired
    }
    const saved = loadSaved();
    return { ...(saved || {}), error: data.error || "http " + code };
  } catch (e) {
    const saved = loadSaved();
    return { ...(saved || {}), error: "offline" };
  }
}

function salaryDateFor(year, month) {
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(SALARY_DAY, lastDay));
}

function daysUntilSalary() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let next = salaryDateFor(today.getFullYear(), today.getMonth());
  if (today >= next) next = salaryDateFor(today.getFullYear(), today.getMonth() + 1);
  return Math.max(1, Math.round((next - today) / 86400000));
}

function fmt(n) {
  return Math.round(n).toLocaleString(LOCALE) + " " + CURRENCY;
}

function buildWidget(data) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#14181f");
  w.setPadding(14, 14, 14, 14);

  if (typeof data.balance !== "number") {
    const t = w.addText(data.error === "reconnect" ? "Reconnect bank" : "No balance yet (" + (data.error || "?") + ")");
    t.textColor = new Color("#ffb020");
    t.font = Font.mediumSystemFont(14);
    return w;
  }

  const days = daysUntilSalary();
  const perDay = data.balance / days;

  const label = w.addText("PER DAY");
  label.textColor = new Color("#8b93a1");
  label.font = Font.semiboldSystemFont(11);

  w.addSpacer(4);

  const big = w.addText(fmt(perDay));
  big.textColor = perDay < 0 ? new Color("#ff5a5f") : new Color("#4ade80");
  big.font = Font.boldRoundedSystemFont(28);
  big.minimumScaleFactor = 0.5;
  big.lineLimit = 1;

  w.addSpacer();

  const left = w.addText(fmt(data.balance) + " left");
  left.textColor = Color.white();
  left.font = Font.mediumSystemFont(12);

  const time = data.updated
    ? new Date(data.updated).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })
    : "";
  const d = w.addText(days + (days === 1 ? " day" : " days") + (time ? " · " + time : ""));
  d.textColor = new Color("#8b93a1");
  d.font = Font.regularSystemFont(12);

  if (data.error === "reconnect") {
    const n = w.addText("Reconnect bank");
    n.textColor = new Color("#ffb020");
    n.font = Font.semiboldSystemFont(11);
  } else if (data.error === "offline") {
    const n = w.addText("Offline, last value");
    n.textColor = new Color("#8b93a1");
    n.font = Font.regularSystemFont(10);
  }

  const next = new Date();
  next.setDate(next.getDate() + 1);
  next.setHours(0, 5, 0, 0);
  w.refreshAfterDate = next;

  return w;
}

// ---------- MAIN ----------
const data = await loadBalance(!config.runsInWidget);
const widget = buildWidget(data);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentSmall();
}
Script.complete();
