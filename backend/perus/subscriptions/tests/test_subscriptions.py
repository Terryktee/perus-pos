from datetime import timedelta
from decimal import Decimal as D

from django.test import TestCase
from django.utils import timezone

from perus.accounts.models import User
from perus.accounts.services import open_session
from perus.core.testing import World
from perus.notifications.models import Notification, QueuedEmail
from perus.subscriptions import services
from perus.subscriptions.models import Invoice, Plan, Subscription


class SubscriptionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        # Prices here are test values. Real plans are created by Perus staff.
        cls.basic = Plan.objects.create(code="basic", name="Basic", monthly_price=D("10"), annual_price=D("100"), trial_days=14, grace_days=7, is_default=True, max_shops=2, max_devices=2, max_users=3)
        cls.plus = Plan.objects.create(code="plus", name="Plus", monthly_price=D("30"), trial_days=14, grace_days=7, features=["intelligence"])
        cls.w = World()
        cls.staff = User.objects.create_user("staff@perus.test", "correct-horse-battery", name="Staff", is_platform_staff=True, email_verified_at=timezone.now())

    def setUp(self):
        self.api = self.w.api(open_session(user=self.staff)[1]["access_token"])

    def sub(self):
        return Subscription.objects.get()

    def ends(self, **kw):
        now = timezone.now()
        Subscription.objects.update(period_start=now - timedelta(days=30), period_end=now + timedelta(**kw))
        services.advance_due()
        return self.sub().status

    def pay(self, invoice, amount, status=200, reference="B1"):
        r = self.api.post(f"/api/v1/platform/invoices/{invoice.pk}/record-payment", {"amount": amount, "method": "bank", "reference": reference, "received_on": "2026-12-01"})
        self.assertEqual(r.status_code, status, r.content)

    def test_signup_starts_a_trial_and_reports_usage(self):
        body = self.w.owner_api.get("/api/v1/subscription").json()
        self.assertEqual((body["subscription"]["status"], body["usage"]["shops"], len(body["plans"])), ("trialing", 2, 2))

    def test_limits_apply_only_when_enforced(self):
        shop = {"name": "Third", "location": str(self.w.shop.location_id)}
        Subscription.objects.update(enforced=True)
        r = self.w.owner_api.post("/api/v1/shops", shop)
        self.assertEqual((r.status_code, r.json()["error"]["code"]), (402, "plan_limit"))
        Subscription.objects.update(enforced=False)
        self.assertEqual(self.w.owner_api.post("/api/v1/shops", shop).status_code, 201)

    def test_features_follow_the_plan(self):
        Subscription.objects.update(enforced=True)
        self.assertEqual(self.w.owner_api.get("/api/v1/intelligence/overview").status_code, 402)
        key = {"name": "ERP", "scopes": ["cloud.view_reports"]}
        self.assertEqual(self.w.owner_api.post("/api/v1/api-keys", key).status_code, 402)
        self.assertEqual(self.w.owner_api.get("/api/v1/api-keys").status_code, 200)
        Subscription.objects.update(plan=self.plus)
        self.assertEqual(self.w.owner_api.get("/api/v1/intelligence/overview").status_code, 200)

    def test_unpaid_goes_to_grace_then_expiry_and_selling_continues(self):
        Subscription.objects.update(enforced=True)
        self.assertEqual(self.ends(days=3), "trialing")
        self.assertEqual(Invoice.objects.get().amount, D("10"))
        self.assertEqual(self.ends(days=-1), "grace")
        self.assertEqual(self.ends(days=-8), "expired")
        self.assertEqual(Invoice.objects.count(), 1)
        self.assertEqual(Notification.objects.filter(kind="subscription").count(), 2)
        self.assertEqual(QueuedEmail.objects.count(), 2)
        v = self.w.product(on_hand=5)
        self.w.open_shift()
        self.assertEqual(self.w.sale([(v, 1)], [("cash_usd", "4.50")]).status_code, 201)
        self.assertEqual(self.w.owner_api.get("/api/v1/reports/summary").status_code, 200)

    def test_payment_activates_only_when_complete(self):
        self.ends(days=-1)
        invoice, end = Invoice.objects.get(), self.sub().period_end
        self.pay(invoice, "4.00")
        self.assertEqual(self.sub().status, "grace")
        self.pay(invoice, "7.00", 422, "B2")
        self.pay(invoice, "6.00", 409, "B1")  # same reference twice
        self.pay(invoice, "6.00", reference="B3")
        sub = self.sub()
        self.assertEqual((sub.status, sub.period_end), ("active", services.add_interval(end, "month")))

    def test_upgrade_is_prorated_and_downgrade_waits(self):
        now = timezone.now()
        Subscription.objects.update(status="active", period_start=now - timedelta(days=15), period_end=now + timedelta(days=15))
        r = self.w.owner_api.post("/api/v1/subscription", {"plan": str(self.plus.pk), "interval": "month"}).json()
        self.assertEqual((r["subscription"]["plan"]["code"], r["invoice"]["amount"]), ("plus", "10.00"))
        r = self.w.owner_api.post("/api/v1/subscription", {"plan": str(self.basic.pk), "interval": "month"}).json()
        self.assertEqual((r["subscription"]["plan"]["code"], r["subscription"]["next_plan"]["code"], r["invoice"]), ("plus", "basic", None))

    def test_cancel_at_period_end(self):
        self.w.owner_api.patch("/api/v1/subscription", {"cancel_at_period_end": True})
        self.assertEqual(self.ends(days=1), "trialing")
        self.assertEqual(self.ends(days=-1), "cancelled")
        self.assertFalse(Invoice.objects.exists())

    def test_a_business_without_a_plan_can_choose_one(self):
        Subscription.objects.all().delete()
        self.assertIsNone(self.w.owner_api.get("/api/v1/subscription").json()["subscription"])
        r = self.w.owner_api.post("/api/v1/subscription", {"plan": str(self.basic.pk), "interval": "year"})
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        self.assertEqual((body["subscription"]["status"], body["subscription"]["interval"]), ("trialing", "year"))
        self.assertEqual(body["invoice"]["amount"], "100.00")
        self.pay(Invoice.objects.get(), "100")
        self.assertEqual(self.sub().status, "active")

    def test_month_ends(self):
        at = timezone.datetime(2027, 1, 31, tzinfo=timezone.get_default_timezone())
        self.assertEqual(services.add_interval(at, "month").day, 28)
        self.assertEqual(services.add_interval(at, "year").year, 2028)

    def test_only_staff_reach_the_platform_side(self):
        for path in ("plans", "invoices", "subscriptions", "tickets", "articles", "incidents", "announcements"):
            self.assertEqual(self.w.owner_api.get(f"/api/v1/platform/{path}").status_code, 403, path)
            self.assertEqual(self.w.till_api.get(f"/api/v1/platform/{path}").status_code, 403, path)
            self.assertEqual(self.api.get(f"/api/v1/platform/{path}").status_code, 200, path)
        r = self.w.owner_api.patch("/api/v1/auth/me", {"is_platform_staff": True})
        self.assertFalse(User.objects.get(pk=self.w.user.pk).is_platform_staff, r.content)

    def test_adjustment_is_logged(self):
        sub = self.sub()
        r = self.api.post(f"/api/v1/platform/subscriptions/{sub.pk}/adjust", {"reason": "Goodwill", "enforced": True})
        self.assertEqual(r.status_code, 200, r.content)
        history = self.api.get(f"/api/v1/platform/subscriptions/{sub.pk}/history").json()
        self.assertEqual(history[0]["data"]["reason"], "Goodwill")
