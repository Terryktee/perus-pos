# TASK 9 — PERUS OUTSTANDING ISSUES, INTEGRATIONS AND PRODUCTION COMPLETION

## 1. OBJECTIVE

Resolve all outstanding technical, operational and product issues identified during the development of Perus.

This task is mandatory and forms part of the original Perus implementation.

Do not create duplicate implementations. Audit the existing codebase and improve existing functionality.

Do not merely document the outstanding issues. Implement and test them.

The objective is to deliver a functional Perus ecosystem consisting of:

- Perus Cloud.
- Perus Intelligence.
- Perus POS Desktop.

Android development is postponed.

---

## 2. POSTGRESQL IMPLEMENTATION AND CONCURRENCY TESTING

### Current issue
PostgreSQL has not been adequately tested. Existing SQLite tests do not demonstrate PostgreSQL transaction locking or concurrent-write behaviour.

### Required implementation

1. Use Docker to run PostgreSQL locally.
2. Configure Django to support PostgreSQL as the primary production database.
3. Preserve SQLite only where appropriate for isolated development or testing.
4. Verify all migrations against PostgreSQL.
5. Test database transactions and row-level locking.
6. Test concurrent stock deductions.
7. Test simultaneous sales from multiple POS devices.
8. Test duplicate transaction prevention.
9. Test inventory transfers and stock adjustments.
10. Test rollback behaviour.
11. Test database connection recovery.

Use:
- `transaction.atomic()`
- `select_for_update()` where appropriate.
- Unique constraints.
- Idempotency keys.
- Database-level integrity constraints.

Create genuine concurrent tests using PostgreSQL rather than relying on SQLite.

Use Django TransactionTestCase or an equivalent approach where necessary.

### Acceptance criteria

- PostgreSQL starts through Docker Compose.
- All migrations apply successfully.
- Concurrent transaction tests run against PostgreSQL.
- Inventory cannot silently become inconsistent.
- Duplicate transactions are prevented.
- Existing functionality remains operational.

---

## 3. ZIMRA FISCALISATION — MANDATORY

### Current issue
Fiscalisation has not been implemented.

Existing receipts are ordinary POS receipts, not verified fiscal receipts.

### Required implementation

Research and implement Zimbabwe's official ZIMRA Fiscalisation Data Management System (FDMS) and Virtual Fiscal Device (VFD) requirements.

Use current official ZIMRA documentation.

Investigate:
- Fiscal device registration.
- Device configuration.
- Authentication.
- Device identification.
- Fiscal day opening.
- Fiscal day closing.
- Invoice submission.
- Credit notes.
- Debit notes, where applicable.
- Receipt signing.
- QR code generation.
- Fiscal receipt verification.
- Submission responses.
- Error handling.
- Retry requirements.
- Offline fiscalisation rules.
- Reporting and reconciliation.

Do not invent endpoints, signatures, request fields or fiscal rules.

### Perus Cloud fiscalisation management

Fiscalisation must be configurable and managed through Perus Cloud.

Create:

Settings → Fiscalisation

Include:
- Business/taxpayer details.
- Tax registration information.
- Fiscal device registration.
- Branch assignments.
- Device assignments.
- Fiscal configuration.
- Connection status.
- Fiscal day status.
- Submission history.
- Receipt history.
- Error monitoring.
- Reconciliation.
- Audit logs.

Allow authorised administrators to configure and monitor fiscalisation for their branches and POS devices.

### Perus POS fiscalisation

The desktop POS must:
- Apply the appropriate fiscal workflow during sales.
- Generate fiscal receipts only when the official requirements are satisfied.
- Preserve required fiscal records.
- Handle network interruptions according to approved ZIMRA rules.
- Maintain fiscal transaction history.
- Prevent duplicate submissions.
- Support fiscal credit notes for eligible returns.
- Print or display the required fiscal receipt information and QR code.

Cloud management must not bypass local fiscal device signing or official transmission requirements.

### Acceptance criteria

- Official specifications have been reviewed and documented.
- Fiscalisation workflow is implemented.
- Cloud configuration is connected to POS.
- Fiscal receipts are distinguishable from ordinary receipts.
- QR codes follow the official specification.
- Sandbox or approved test environment is used where available.
- Unverified functionality is clearly identified.
- No false ZIMRA compliance claims.

Production activation and certification must remain subject to ZIMRA requirements and approval.

---

## 4. PAYMENT INTEGRATION ARCHITECTURE

### Current issue

- No direct EcoCash adapter.
- Paynow refunds require manual processing through the Paynow portal.
- Card and bank payments are recorded by reference and remain unverified until reconciliation.

### Required approach

Build a provider-independent payment architecture.

Do not tightly couple checkout functionality to a single payment provider.

Create a common payment interface supporting:

- Payment initiation.
- Payment status.
- Payment confirmation.
- Payment failure.
- Refund requests.
- Reversals where supported.
- Transaction references.
- Webhook processing.
- Reconciliation.
- Idempotency.
- Audit history.

### Provider investigation

Research official documentation and available integration options for:

1. Zimswitch.
2. Paynow Zimbabwe.
3. EcoCash merchant integration.
4. Other suitable Zimbabwean payment providers.
5. Bank-provided payment APIs and acquiring services.

Prioritise Zimswitch if a suitable merchant integration is available.

Compare providers based on:
- API availability.
- Merchant onboarding.
- Supported payment methods.
- QR support.
- Card support.
- Mobile money support.
- Transaction verification.
- Refund support.
- Sandbox availability.
- Fees, where publicly documented.
- Integration complexity.

Use official documentation rather than unofficial examples.

If a suitable Zimswitch integration is unavailable, identify the best documented alternative and implement a provider adapter.

Do not invent API endpoints or simulate production payment confirmation.

### Paynow

Keep the existing Paynow integration where functional.

For refunds:
- Maintain manual portal processing if no supported refund API exists.
- Record the original transaction reference.
- Record the refund reference.
- Record amount and reason.
- Require authorised staff.
- Maintain an audit trail.
- Update the transaction only after authorised confirmation.

Do not pretend that the refund was automatically processed.

### Card and bank payments

Retain reference-based recording and reconciliation.

Allow transactions to remain:

- Pending.
- Unverified.
- Verified.
- Failed.
- Reversed.
- Refunded.

Only authorised reconciliation should change an unverified payment to verified unless an authenticated provider confirmation is received.

### EcoCash

Investigate official merchant/developer integration availability.

If credentials or merchant approval are unavailable:
- Implement the adapter interface.
- Prepare secure configuration.
- Build a sandbox or test harness.
- Document exact onboarding requirements.

Do not invent EcoCash API behaviour.

### Acceptance criteria

- Provider-independent payment architecture exists.
- Existing Paynow functionality remains intact.
- Payment statuses are accurate.
- Reconciliation is auditable.
- Duplicate callbacks cannot create duplicate payments.
- External provider limitations are documented.

---

## 5. SUBSCRIPTION MANAGEMENT

### Current issue
Subscriptions have not been implemented.

### Required implementation

Build Perus SaaS subscription management in Perus Cloud.

Include:
- Subscription plans.
- Monthly and annual billing options where supported.
- Trial periods.
- Manual payment recording.
- Subscription activation.
- Subscription renewal.
- Expiry handling.
- Grace periods.
- Upgrade and downgrade.
- Plan limits.
- Feature access.
- Branch/device/user limits where applicable.
- Subscription history.
- Invoices.
- Payment status.
- Administrator controls.

Support the Perus platform administrator managing subscriptions across tenants.

Support tenant administrators viewing their own subscription information.

Do not disable access to financial records or essential data export when a subscription expires.

Keep subscription enforcement configurable and auditable.

---

## 6. SUPPORT MANAGEMENT

### Current issue
Support functionality has not been implemented.

### Required implementation

Create a support system within Perus Cloud.

Include:
- Support tickets.
- Ticket categories.
- Priorities.
- Ticket status.
- Attachments.
- Replies.
- Assignment.
- Internal notes.
- Resolution tracking.
- Support history.
- Notifications.

Provide separate interfaces for:
- Perus platform support administrators.
- Business administrators.
- Authorised business staff.

Add:
- Knowledge base.
- Frequently asked questions.
- Troubleshooting guides.
- System status information.

Ensure strict tenant isolation.

---

## 7. REMOVE FRONTEND MOCK DATA

### Current issue
The frontend still uses mock data.

This is unacceptable for a production commercial POS and SaaS platform.

### Required implementation

Audit the complete frontend.

Identify:
- Hardcoded dashboard values.
- Fake sales.
- Fake inventory.
- Fake customers.
- Fake products.
- Fake charts.
- Mock transactions.
- Placeholder payment statuses.
- Static reports.
- Simulated notifications.

Replace production-facing mock data with actual backend API integration.

All displayed business information must come from the authenticated tenant's real data.

Implement:
- API loading states.
- Empty states.
- Error states.
- Permission states.
- Retry functionality.
- Pagination.
- Filtering.
- Date ranges.
- Proper validation.

Dashboard calculations must be based on actual database records or documented analytical datasets.

Do not silently display sample values when an API fails.

Where a business has no data, display a genuine empty state.

### Testing

Test:
- Creating a product and seeing it in the catalogue.
- Creating a sale and seeing it in sales history.
- Updating stock and seeing the inventory change.
- Creating a customer and seeing the customer record.
- Generating reports from actual transactions.
- Switching between tenants without exposing other tenant data.

Mock data is permitted in isolated automated tests and development fixtures, but must never masquerade as live business data.

### Acceptance criteria

All production-facing screens use real API data.

No fake financial or operational information remains.

---

## 8. DOCKERIZATION

Use Docker for the services that benefit from containerisation.

Include:
- PostgreSQL.
- Redis.
- Django.
- Cloud frontend.
- Celery workers.
- Celery Beat if required.
- Reverse proxy.

Provide development and production Compose configurations.

Preserve persistent data.

Include health checks, environment variables, secure configuration and database readiness.

Desktop POS must remain independently executable and capable of offline operation.

---

## 9. TESTING AND VALIDATION

Create automated tests covering all the above functionality.

Required:
- PostgreSQL concurrency tests.
- Fiscalisation tests.
- Payment state tests.
- Refund workflow tests.
- Subscription tests.
- Support ticket tests.
- API integration tests.
- Frontend real-data tests.
- Tenant isolation tests.
- Docker startup tests.

Record actual results.

Distinguish between:
- Implemented.
- Automated tested.
- Sandbox tested.
- Physically tested.
- Authority/provider approved.
- Production verified.

---

## 10. FINAL ACCEPTANCE CRITERIA

Task 9 cannot be marked complete until:

1. PostgreSQL has passed real concurrency testing.
2. Fiscalisation has been implemented to the extent permitted by official specifications and available test access.
3. Fiscal receipt workflows are distinct from ordinary receipts.
4. Payment architecture supports replaceable providers.
5. Paynow refund limitations are accurately handled.
6. Subscription management works.
7. Support management works.
8. Production-facing frontend mock data has been removed.
9. All operational dashboards use actual data.
10. Docker configurations build and start successfully.
11. Automated tests pass.
12. All external approval and credential blockers are documented.

Do not declare Perus fully production-ready if legal approvals, provider credentials, physical hardware tests or required external validations are outstanding.

Continue with all locally executable work even when external approvals are unavailable.