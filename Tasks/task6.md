# PERUS — WHATSAPP BUSINESS, EMAIL AND NOTIFICATION CENTRE

Build a unified communication system for Perus Cloud and Perus POS.

WhatsApp is an important communication channel for our target market, so design the system to support WhatsApp Business Platform integrations.

Also support email and other configurable providers.

## 1. COMMUNICATION CHANNELS

Implement provider adapters for:
- WhatsApp Business Platform / Cloud API.
- Email providers.
- SMS providers.
- In-app notifications.

Do not hardcode a single provider into the business logic.

## 2. BUSINESS ANNOUNCEMENTS

Businesses must be able to receive announcements about:
- New Perus features.
- Newly available integrations.
- Service updates.
- Maintenance notices.
- New products and services.
- Subscription information.
- Security notices.

Create a central Perus announcement management module.

Allow authorised administrators to create and schedule announcements.

## 3. CUSTOMER COMMUNICATION

Allow merchants to communicate with their own customers.

Examples:
- Order confirmation.
- Payment confirmation.
- Receipt delivery.
- Order ready for collection.
- Delivery updates.
- Service notifications.
- Loyalty rewards.
- Customer-approved promotions.

## 4. WHATSAPP IMPLEMENTATION

Use official WhatsApp Business APIs.

Implement:
- Business account configuration.
- Phone number configuration.
- Template management.
- Template approval status.
- Message sending.
- Webhook callbacks.
- Delivery status.
- Failure handling.
- Rate limits.
- Retry policies.
- Opt-in records.
- Opt-out handling.
- Communication history.

Support approved templates for messages initiated outside the applicable customer service window.

Do not use unofficial WhatsApp automation or personal WhatsApp accounts as a substitute for the official business API.

## 5. EMAIL

Implement:
- HTML email templates.
- Plain-text alternatives.
- Transactional email.
- Announcement email.
- Scheduled email.
- Delivery tracking where supported.
- Bounce handling.
- Unsubscribe management.

## 6. CUSTOMER PREFERENCES

Allow users to control:
- WhatsApp notifications.
- Email notifications.
- Marketing communications.
- Transactional notifications.
- Product announcements.

Keep marketing consent separate from necessary service notifications.

## 7. COMMUNICATION DASHBOARD

Provide:
- Total messages.
- Sent.
- Delivered.
- Failed.
- Pending.
- Provider status.
- Message history.
- Template status.
- Usage limits.
- Costs where available.

## 8. SECURITY

Protect phone numbers, email addresses and message content.

Implement access controls, audit logs and secure provider credentials.

## 9. TESTING

Create provider sandbox tests and webhook tests.

Do not mark WhatsApp or email production delivery as functional until a real provider connection has been tested.

Document all credentials, business verification and template approval requirements.