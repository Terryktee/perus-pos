# Selling without internet, and syncing

Being offline is a normal state for a till. Every sale is priced, numbered, stored and printed locally, online or not.

```mermaid
sequenceDiagram
  participant S as Screen
  participant T as Till service
  participant C as Perus Cloud
  S->>T: Sell
  T->>T: One database transaction: sale, stock, drawer, queue
  T-->>S: Receipt
  loop every 5 seconds, if something waits
    T->>C: POST /sync/push (up to 100, oldest first)
    C-->>T: accepted or rejected, for each record
  end
  T->>C: GET /sync/pull?cursor (every minute)
  C-->>T: Prices, staff, stock, settings that changed
```

- A record leaves the queue only when the cloud has confirmed it. Its id makes sending it twice harmless.
- After a failure the till waits 2, 4, 8 … up to 120 seconds, with some spread. The line itself is checked every 15 seconds.
- A record the cloud refuses is **set aside**, not lost: it is shown under *Sync*, does not hold up the others, and can be
  sent again.
- A sale that broke a rule offline still happened. It is accepted and marked for review: `stock_went_negative`,
  `price_differs`, `total_mismatch`, `wallet_payment_unverified`, or `…_without_approval`.
- The customer pays what the till showed. The cloud does not reprice, it marks the difference.
- Stock changes are sent as changes, never as totals, so two tills cannot overwrite each other.

## What works offline

| Works | Needs a connection |
|---|---|
| Sales, refunds, voids, exchanges, holding a sale, opening and closing the drawer, PIN sign-in, approvals, printing, restaurant orders, signing fiscal receipts | Collecting mobile money or an online card payment, submitting fiscal receipts to ZIMRA, opening and closing a fiscal day with ZIMRA, new products and staff, balances changed elsewhere |

A mobile-money or card reference can be typed instead. It counts as **unverified** until someone matches it with a statement.

## Kept safe on the till

The device token, PIN hashes, branch key and fiscal key are encrypted with a key that Windows ties to the user account. The
sales themselves are not encrypted: use BitLocker on computers that can be stolen. Short PINs can be guessed by someone who
gets hold of their hashes, which is why these are encrypted, and why a lost till should be revoked in Perus Cloud.

## Tested scenarios

[offline.test.ts](../apps/pos/agent/test/offline.test.ts) and [branch.test.ts](../apps/pos/agent/test/branch.test.ts) run the
real till service against a real Django server and break the connection between them.

| # | Scenario | Must hold |
|---|---|---|
| 1 | Sale online | The till and the cloud agree to the cent |
| 2 | Sales, refunds, voids and cash while offline | Each is uploaded once |
| 3 | The cloud's answer is lost | Nothing is recorded twice |
| 4 | Power cut | Finished sales and the open drawer are still there |
| 5 | A price changed meanwhile | The customer pays the price shown; the sale is marked |
| 6 | The cloud refuses a record | It is set aside, and the rest continues |
| 7 | Wrong total, low stock, missing reference, wrong PIN | The till refuses |
| 8 | Closing the drawer in two currencies | Agrees with the cloud |
| 9 | The till is revoked | It stops talking to the cloud, keeps its sales, and can be paired again |
| 10 | Several tills, no internet | Orders, kitchen, payments and stock pass between them |

## Troubleshooting

| What you see | Likely cause | What to do |
|---|---|---|
| "Offline" but the internet works | A firewall or DNS blocks the API address | Open `https://<API address>/health` in a browser on the till. It must answer |
| "This till is no longer authorised" | It was revoked, or restored from an old backup | Pair it again in Perus Cloud. Waiting sales are then uploaded |
| Records set aside | The cloud refused them; the reason is shown | Correct the cause in Perus Cloud, for example restore a deleted employee, then press *Send again* |
| Sales arrive with the wrong time | The clock of the computer is wrong | Correct it in Windows. The till allows for small differences by itself |
| Stock differs between tills | The branch network is down | See [LAN_ARCHITECTURE.md](LAN_ARCHITECTURE.md#troubleshooting). It evens out once all have synced |
| "The Perus POS service on this computer is not answering" | The service stopped | Start *Perus POS* from the desktop. It restarts by itself after a crash |
| The till does not start after changing the Windows user | The key belongs to the previous user | Sign in as that user, or install and pair again |
