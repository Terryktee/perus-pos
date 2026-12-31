# Hardware

**No physical device has been tested.** The code speaks the common languages of these devices, and the tests check the bytes
sent. Try each model with this list before promising it to a customer.

| Device | Connection | Language | Checked by | Physical test |
|---|---|---|---|---|
| Receipt printer, 58 or 80 mm | Network, port 9100 | ESC/POS | Automated: a receipt arrives at a stand-in printer and adds up on paper | None |
| Receipt printer | USB, through the Windows printer driver, raw | ESC/POS | Written, never printed | None |
| Kitchen printer, one per station | As above | ESC/POS | Automated: content of the ticket | None |
| Cash drawer | Through the receipt printer, pin 2 or 5 | ESC/POS pulse | Automated: the bytes | None |
| Label printer | Network or Windows | ZPL, or ESC/POS | Automated: the bytes | None |
| Barcode scanner | USB or Bluetooth, acting as a keyboard with Enter | EAN-13, EAN-8, UPC-A, UPC-E, Code 128 | Automated: codes typed in a real browser | None |
| Scale | Network, one reading per question | Text with a weight and unit | Automated: several formats | None |
| Card machine | None; its reference is typed | – | – | See [payments](PAYMENT_INTEGRATIONS.md) |
| ZIMRA fiscal device | None needed; the till is a virtual one | FDMS 7.2 | Simulator | See [fiscalisation](FISCALISATION.md) |

Serial scales and scanners in serial mode are not supported directly. A serial-to-network adapter can connect a scale.

## Choosing devices

- **Printer:** ESC/POS, and *QR code* in its data sheet; the fiscal receipt needs it. Prefer a network connection with a fixed address.
- **Drawer:** RJ11, 24 V, connected to the printer.
- **Scanner:** a 2D model in keyboard mode, set to send Enter after each code.
- **Computer:** 64-bit Windows 10 or 11 with Microsoft Edge, 4 GB of memory, and an SSD.

## Test for each model

1. *Settings → Print a test page*: all text readable, nothing cut off, the paper is cut.
2. A receipt with a QR code, scanned with a phone.
3. A sale paid in cash opens the drawer; one paid by card does not.
4. Paper out, then printer off, during a sale: the sale is kept, and the receipt prints again from the history.
5. Scan ten products quickly: none missing, none twice.
6. Weigh something: the weight on the screen equals the scale.
7. Write down model, firmware, connection and date in the table above.
