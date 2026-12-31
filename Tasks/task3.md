# PERUS — OFFLINE-FIRST, LAN AND DISTRIBUTED SYNCHRONISATION

Act as a senior distributed-systems engineer.

Implement the complete offline-first and multi-device architecture for Perus POS.

This is a core product requirement, not an optional feature.

## 1. Required operating modes

MODE A: SINGLE DEVICE

A POS computer must operate independently, even without internet or LAN.

MODE B: BRANCH LAN

Multiple computers at a business location must coordinate operations over a local network.

MODE C: ONLINE

Devices synchronise directly with Perus Cloud.

MODE D: HYBRID

Devices use LAN and cloud connectivity whenever available.

No mode should unnecessarily disable another.

## 2. Local data

Implement a local SQLite database for the desktop POS.

Store the operational data necessary to continue working offline:

- Products.
- Product prices.
- Tax configuration.
- User permissions.
- Customers.
- Inventory snapshots.
- Orders.
- Sales.
- Payment records.
- Shifts.
- Receipts.
- Pending synchronisation events.
- Device configuration.

Use local transactions and appropriate database constraints.

Sensitive information must be protected.

## 3. Synchronisation engine

Implement:
- Transactional outbox.
- Event identifiers.
- UUIDs.
- Idempotency keys.
- Event versioning.
- Retry queues.
- Exponential backoff.
- Duplicate detection.
- Conflict detection.
- Conflict resolution.
- Sync checkpoints.
- Tombstones.
- Event acknowledgements.
- Dead-letter queues.
- Sync health monitoring.

Never silently delete an unsynchronised transaction.

Never duplicate a sale when a request is retried.

Never assume timestamps alone are sufficient for conflict resolution.

Use appropriate domain-specific conflict rules.

## 4. LAN architecture

Design a secure local network discovery and communication mechanism.

Support:
- Device registration.
- Local device discovery.
- Authenticated communication.
- Secure pairing.
- Local event distribution.
- Order broadcasting.
- Inventory coordination.
- Kitchen order communication.
- Connection recovery.
- Network partition handling.

A local gateway or coordinating service may be used, but standalone computers must continue working if that service is unavailable.

Support multiple shops within one location.

Each POS must retain its own identity and local operational data.

## 5. Example scenarios to implement and test

Scenario 1:
Two cashiers sell products while connected to the LAN.

Scenario 2:
One cashier loses internet but remains connected to the LAN.

Scenario 3:
One cashier loses both LAN and internet.

Scenario 4:
The local gateway restarts while cashiers are selling.

Scenario 5:
The same product is sold on two disconnected computers.

Scenario 6:
A cashier creates an order while the kitchen terminal is temporarily disconnected.

Scenario 7:
Two devices reconnect after working independently for several hours.

Scenario 8:
A device is revoked by the business administrator.

Scenario 9:
A transaction is uploaded twice because of a timeout.

Scenario 10:
The application closes unexpectedly during synchronisation.

For each scenario, define expected behaviour and automated tests.

## 6. Important inventory rules

Never assume that a local inventory snapshot is the absolute current stock when multiple devices operate independently.

Implement stock movements as auditable events.

Provide configurable stock reservation and overselling policies.

Clearly distinguish:
- Local available stock.
- Branch available stock.
- Cloud-reported stock.
- Pending stock movements.

## 7. Operational interface

Provide:
- Online/offline indicator.
- LAN connection indicator.
- Last successful sync.
- Pending transaction count.
- Sync errors.
- Device identity.
- Manual retry.
- Device diagnostics.

## 8. Deliverables

Implement the synchronisation engine, LAN services, database models, APIs, desktop integration and comprehensive tests.

Create architecture diagrams and a troubleshooting guide.

Demonstrate the scenarios through automated tests and actual multi-device testing.

Do not mark synchronisation complete based only on successful API requests.