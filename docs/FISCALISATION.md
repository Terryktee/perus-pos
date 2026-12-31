# Fiscalisation (ZIMRA)

**Perus is not approved by ZIMRA, and must not be described as compliant.** The code follows the published specification and has
only been run against a simulator.

Source, read on 2026-12-30: [Fiscal Device Gateway API, version 7.2](https://www.zimra.co.zw/downloads/9-domestic-taxes?download=3807%3Afiscalisation-api-documentation),
and ZIMRA's own interface descriptions at `https://fdmsapitest.zimra.co.zw/swagger/`.

## How it works

The till is the fiscal device. It makes its own key, which never leaves it. Perus Cloud sets it up, watches it, and checks its
signatures, but cannot issue or change a fiscal receipt.

```mermaid
sequenceDiagram
  participant M as Manager, Perus Cloud
  participant T as Till
  participant Z as ZIMRA
  M->>T: Device ID, serial number, activation key
  T->>T: Make a key
  T->>Z: Verify taxpayer, register, receive the certificate
  T->>Z: Get configuration: taxes, limits, QR address
  T->>Z: Open the fiscal day
  loop each sale or refund
    T->>T: Sign, chain to the previous receipt, print with QR code
    T->>Z: Submit, in order
  end
  T->>Z: Close the day with signed counters
  T->>M: Receipts, days and answers
```

- **No connection:** receipts are still signed and printed, and submitted in order later. A lost answer is not submitted as a new
  receipt; the till first asks ZIMRA for its last receipt.
- **Day too long:** ZIMRA limits how long a day may stay open. The till closes it in time by itself if it is connected and all
  receipts are accepted. Otherwise it stops selling at the limit, because a receipt would be invalid.
- **Refunds:** a refund or void of a fiscal receipt gives a credit note that names the original. An exchange gives a credit note and
  an invoice.
- **Ordinary receipts:** a till without a fiscal device keeps selling, and its receipts say nothing fiscal. Receipts of ZIMRA's test
  environment say so on paper.

## Set-up

1. The business registers with ZIMRA for fiscalisation and receives a device ID, serial number and activation key for each till.
2. In Perus Cloud, open *Fiscalisation → Fiscal devices*, add the device, and choose the till and *Test*.
3. The till registers at its next sync. Sell, refund, close the day, and compare with ZIMRA's portal.
4. When ZIMRA has approved the software, add the production device.

*Fiscalisation* also shows submissions, errors, days, reconciliation and the history of changes. It needs the permission
`cloud.manage_fiscalisation`.

## Not done, or not certain

| Point | State |
|---|---|
| Approval | The model name and version must be registered with ZIMRA. Only the owner of Perus can apply |
| ZIMRA's test environment | Not used: it needs a device ID and activation key |
| Published examples | The receipt, day and most receipt variants match. *FiscalInvoice 2* and *DebitNote 2* match no reading of the rules. Ask ZIMRA |
| Order of the day's counters | The text can be read in two ways. The day example matches the one used here. Confirm in the test environment |
| Debit notes | Not issued. A till has no occasion for one: it makes a new sale |
| Offline mode of the device (files instead of submissions) | Not built. Perus uses online mode, with late submission after an interruption. Confirm that this suits the business |
| ZiG receipts | Receipts are issued in USD, also when paid in ZiG. Confirm with ZIMRA before selling mostly in ZiG |
| Renewal of the certificate | Built, tested with the simulator only |
