# PERUS — FULL SYSTEM QA, INTEGRATION AND PRODUCTION READINESS AUDIT

Act as an independent principal engineer and software quality assurance architect.

Audit the entire Perus ecosystem.

Do not assume that features work because their code exists.

Test the actual implementations.

## 1. SYSTEM TESTING

Test:
- Cloud registration.
- Tenant creation.
- Authentication.
- Permissions.
- Branch management.
- Shop management.
- Device registration.
- Product creation.
- Inventory management.
- Checkout.
- Payments.
- Returns.
- Refunds.
- Fiscalisation.
- Reporting.
- External integrations.
- WhatsApp.
- Email.
- Hardware.

## 2. OFFLINE TESTING

Test actual offline scenarios.

Disconnect internet.

Disconnect LAN.

Restart devices.

Restart the local gateway.

Create transactions on multiple devices.

Reconnect.

Check for:
- Lost transactions.
- Duplicate transactions.
- Incorrect stock.
- Duplicate payments.
- Synchronisation loops.
- Data corruption.
- Incorrect permissions.

## 3. FINANCIAL ACCURACY

Validate:
- Tax calculations.
- Discounts.
- Split payments.
- Refunds.
- Returns.
- Cash reconciliation.
- Payment reconciliation.
- Stock valuation.
- Cost of goods sold.
- Gross profit.

Use decimal-safe financial calculations.

Never use floating-point arithmetic for monetary values.

## 4. SECURITY

Audit:
- Tenant isolation.
- Authentication.
- API permissions.
- Device authentication.
- Token security.
- Secrets management.
- Webhook verification.
- Data encryption.
- File uploads.
- SQL injection risks.
- Cross-site scripting.
- Rate limiting.
- Audit logs.

## 5. PERFORMANCE

Test:
- Large product catalogues.
- Multiple simultaneous cashiers.
- Large imports.
- Multiple branches.
- Large transaction histories.
- Background jobs.
- Synchronisation queues.
- Dashboard queries.

Identify bottlenecks and optimise them.

## 6. HARDWARE AND EXTERNAL INTEGRATIONS

Produce a separate verification report for each integration.

Distinguish between:
- Code implemented.
- Mock tested.
- Sandbox tested.
- Actual hardware tested.
- Provider approved.
- Production verified.

## 7. PRODUCTION READINESS

Review:
- Docker.
- Environment variables.
- Database migrations.
- Backups.
- Logging.
- Monitoring.
- Error reporting.
- Deployment scripts.
- Database recovery.
- Security configuration.
- Documentation.

## 8. FINAL DELIVERABLE

Produce a comprehensive report containing:

1. Features implemented.
2. Features tested.
3. Features failing.
4. Security issues.
5. Performance issues.
6. Missing integrations.
7. Hardware compatibility.
8. Fiscalisation status.
9. Offline and LAN test results.
10. Production blockers.
11. Recommended fixes.

Do not declare Perus production-ready until critical business workflows have passed their tests.