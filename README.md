# Daily Budget Widget

An iPhone home screen widget that shows how much money I can spend per day until my next salary, calculated from my real bank balance.

```
daily budget = money left in account / days until next salary
```

The number updates itself as the balance changes. On the day before payday it shows the whole balance, since only one day remains.

## How it works

```
Danske Bank (SE)
      │  PSD2 open banking, approved once with BankID
      ▼
Enable Banking API  (restricted mode: own accounts, free, non-commercial)
      ▼
Cloudflare Worker + KV cache  (holds the private key, caches the balance)
      ▼
Scriptable widget on iPhone  (does the division and draws the widget)
```

- **Enable Banking** provides the bank connection. Restricted production mode lets an individual link their own accounts for personal, non-commercial use without a contract.
- **A Cloudflare Worker** signs the API requests with the private key, which is stored as a secret and never reaches the phone. It returns just the balance, cached for 6 hours to stay within PSD2's limit of four unattended checks per day.
- **Scriptable** (a free iOS app) runs a JavaScript file and shows the result as a widget. It needs no Mac and no Apple developer account.

## Files

| File | Purpose |
|---|---|
| `link_bank.py` | One-time script run on a computer. It does the BankID authorization and prints the account `uid`. |
| `worker.js` | Cloudflare Worker that fetches and caches the balance. |
| `DailyBudgetBank.js` | The Scriptable widget. |

## Setup

1. **Register an app** in the Enable Banking Control Panel as a *Production* application. Choose "generate in the browser", save the downloaded `.pem` private key, and note the application ID.
2. **Activate it** with "Activate by linking accounts" and approve with BankID. This only activates the app in restricted mode. It does not authorize API access.
3. **Authorize via the API** by running `python3 link_bank.py` (needs `pyjwt`, `cryptography`, `requests`). Approve with BankID again, paste the redirected address back, and note the printed account `uid`.
4. **Deploy the Worker** on Cloudflare:
   - Create a Worker and paste in `worker.js`.
   - Create a KV namespace and bind it as `BUDGET_KV`.
   - Add four secrets: `APP_ID`, `PRIVATE_KEY` (full `.pem` contents), `ACCOUNT_UID`, and `API_TOKEN` (a random string you make up, for example from `openssl rand -hex 24`).
5. **Test** with `curl -H "Authorization: Bearer <API_TOKEN>" https://<worker>.workers.dev/`. Use the `/balances` path to see every balance type the bank returns, and set the optional `BALANCE_TYPE` secret if the default doesn't match your banking app.
6. **Add the widget:** install Scriptable, add `DailyBudgetBank.js`, set `WORKER_URL`, `API_TOKEN` and `SALARY_DAY`, add a small Scriptable widget to the home screen, and set its script and *When Interacting* to *Run Script*.

## Behavior and limitations

- The balance is cached for 6 hours. Tapping the widget requests a refresh, but only if the cache is over an hour old.
- Bank consent expires after a set period (90 days was requested). The widget then shows "Reconnect bank", and you rerun `link_bank.py` and update the `ACCOUNT_UID` secret.
- If the bank is unreachable, the widget shows the last known value.
- If the salary day doesn't exist in a month (for example the 31st), the last day of that month is used.
- Salary is assumed to arrive on a fixed day. Weekend adjustments are not handled.
- Restricted mode is for your own accounts and non-commercial use. Check Enable Banking's terms before relying on it.

## Security

- Never commit your `.pem` key, `link_result.json`, the `API_TOKEN`, or the account `uid`. Add them to `.gitignore`.
- The private key lives only in Cloudflare secrets and on your computer.
- The widget script contains `API_TOKEN`, so keep your configured copy out of the repo and commit only a version with placeholders.
