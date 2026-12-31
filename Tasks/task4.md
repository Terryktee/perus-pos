# PERUS — PAYMENTS, HARDWARE, BARCODE AND FISCALISATION

Act as a senior payment systems, hardware integration and fiscalisation engineer.

Implement a complete integration layer for Perus.

Every integration must be independently configurable, testable and replaceable.

## A. PAYMENT ARCHITECTURE

Build a common payment interface with provider-specific adapters.

Payment methods must include:

- Cash.
- EcoCash.
- EcoCash QR.
- Card.
- Contactless card payments.
- Tap and Go, after identifying its actual provider.
- Bank transfer.
- Other configurable mobile money providers.
- Split payments.

Implement:
- Payment initiation.
- Payment status.
- Transaction references.
- Provider callbacks.
- Transaction lookup.
- Payment reconciliation.
- Refunds.
- Reversals.
- Failed payments.
- Duplicate prevention.
- Timeout handling.
- Offline payment recording where appropriate.

Do not confuse recording an offline payment claim with confirming a payment.

## B. ECOCASH

Use the official EcoCash developer portal and current documentation.

Implement the actual documented APIs.

Include:
- Sandbox credentials.
- Payment requests.
- Customer confirmation flows.
- Transaction lookups.
- Payment notifications.
- Refunds and reversals.
- Idempotency.
- Reconciliation.
- Production configuration.

Implement a sandbox test suite.

Do not hardcode credentials.

Do not claim production integration is complete without EcoCash approval and live testing.

## C. QR PAYMENTS

Implement a QR payment workflow.

Distinguish:
1. Merchant payment QR.
2. Dynamic transaction-specific QR.
3. Static merchant QR, if supported by the payment provider.
4. Fiscal receipt QR.

A dynamic payment QR should be associated with a specific transaction reference and amount where supported.

Never mark a payment as paid merely because a customer scanned a QR code.

Verify the transaction through the payment provider.

## D. TAP AND GO / CARD TERMINALS

Research and identify the actual Tap and Go service and available acquiring-bank or payment-terminal integrations.

Determine:
- API availability.
- SDK availability.
- Terminal compatibility.
- Certification requirements.
- Supported transaction types.
- Refund and reversal capabilities.
- Offline transaction limitations.

Implement a provider adapter only against documented interfaces.

Provide a simulated terminal adapter for automated testing, clearly labelled as a simulator.

Do not represent the simulator as a live card integration.

## E. BARCODE SCANNING

Support:
- USB barcode scanners.
- Bluetooth scanners.
- Camera scanning.
- EAN-13.
- EAN-8.
- UPC-A.
- UPC-E.
- Code 128.
- QR codes where appropriate.

Support scanners that behave as keyboard input.

Implement:
- Scan detection.
- Fast product lookup.
- Duplicate scan handling.
- Unknown barcode handling.
- Barcode assignment.
- Barcode generation.
- Label printing.
- Multiple barcodes per product where appropriate.

A cashier must be able to scan repeatedly without clicking into a search box each time.

## F. HARDWARE ABSTRACTION

Build hardware drivers/adapters for:

- ESC/POS thermal printers.
- USB printers.
- Network printers.
- Bluetooth printers.
- Cash drawers.
- Customer displays.
- Barcode scanners.
- Weighing scales.
- Kitchen printers.
- Kitchen displays.
- Supported card terminals.
- Fiscal printers.

Provide:
- Device discovery.
- Connection status.
- Configuration.
- Test printing.
- Error recovery.
- Device logs.
- Hardware diagnostics.

Create an actual hardware compatibility matrix.

Where physical hardware is unavailable, provide test simulators and clearly identify unverified devices.

## G. ZIMRA FISCALISATION

Treat this as a dedicated compliance module.

Study the current official ZIMRA Fiscalisation Data Management System documentation.

Implement the documented Virtual Fiscal Device API.

Support:
- Taxpayer configuration.
- Branch configuration.
- Fiscal device registration.
- Fiscal day opening.
- Fiscal day closing.
- Fiscal invoices.
- Credit notes.
- Debit notes.
- Device signatures.
- Fiscalisation submissions.
- FDMS response handling.
- Receipt verification.
- Fiscal QR code generation.
- Fiscal reports.
- Transaction audit trails.
- Error and retry management.

Respect ZIMRA's actual fiscal day, receipt-signing, configuration and transmission requirements.

Handle network interruptions according to the official fiscalisation specification. Do not invent an offline approval mechanism.

Support both:
- Software-based virtual fiscalisation.
- Integration with compatible approved hardware fiscal devices.

Do not claim that Perus is ZIMRA-certified or compliant until the applicable testing, onboarding and approval requirements are completed.

Create separate configuration for different tax jurisdictions so the architecture can support other countries later.

## H. TESTING

Create automated tests for:
- Successful payments.
- Failed payments.
- Timeouts.
- Duplicate callbacks.
- Reversals.
- Refunds.
- Invalid QR payments.
- Fiscal submission failures.
- Device disconnection.
- Printer failures.
- Scanner input.
- Fiscal day restrictions.

Produce an integration status report with:
IMPLEMENTED
SANDBOX TESTED
HARDWARE TESTED
PROVIDER APPROVED
PRODUCTION VERIFIED

Never mark a higher status based on a lower one.