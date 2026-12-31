# Integration status

Updated 2026-12-30.

| Integration | Implemented | Automated tests | Sandbox | Real device | Approved by the other side | In production | What it waits for |
|---|---|---|---|---|---|---|---|
| Paynow: EcoCash, InnBucks | Yes | Yes, imitation | No | – | No | No | Integration id and key |
| EcoCash direct, with refunds | Yes | Yes, imitation | No | – | No | No | Merchant account; live address |
| ZimSwitch Online, cards | Yes | Yes, imitation | No | – | No | No | Entity id and token; live address |
| Card machine at the counter | Reference only | Yes; the paths of a real one with a simulator | – | No | No | No | The bank's interface documents |
| QR payments | No | – | – | – | – | – | No published interface found |
| ZIMRA FDMS 7.2 | Yes | Yes, simulator and published examples | No | – | No | No | Device ID, activation key, approval of the software |
| WhatsApp (Meta Cloud API) | Yes | Yes, imitation | No | – | No | No | Meta business account, number, templates |
| Email over SMTP, returned mail | Yes | Yes | No | – | – | No | Mail account |
| SMS (Twilio) | Yes | Yes, imitation | No | – | No | No | Twilio account and sender |
| Webhooks to other systems, API keys | Yes | Yes | – | – | – | No | – |
| Imports: CSV, Excel, API, webhook, scheduled address | Yes | Yes; CSV also in a browser | – | – | – | No | Files of real customers, to try |
| Ready-made links to named accounting systems or other POS | No: use the general imports | – | – | – | – | – | Choice of systems and access to them |
| Direct connection to a customer's database | No | – | – | – | – | – | See the [roadmap](IMPLEMENTATION_ROADMAP.md) |
| Receipt, kitchen and label printers, drawer, scale, scanner | Yes | Yes, bytes and stand-ins | – | **No** | – | No | Devices. See [HARDWARE_INTEGRATIONS.md](HARDWARE_INTEGRATIONS.md) |

"Imitation" means a stand-in written from the provider's documents. It shows that Perus follows them as we read them. It does not show that
the provider agrees.
