import re
import uuid
from datetime import timedelta

from django.core import mail
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from perus.accounts.models import AuthSession, Membership, OneTimeToken, User
from perus.audit.models import AuditEvent
from perus.core.testing import PASSWORD, World
from perus.devices import services as devices
from perus.devices.models import Device


class SignUpTests(TestCase):
    def test_full_onboarding_journey(self):
        api = APIClient()
        with self.captureOnCommitCallbacks(execute=True):
            r = api.post("/api/v1/auth/sign-up", {"name": "Tariro", "email": "T@Example.com", "password": PASSWORD})
        self.assertEqual(r.status_code, 201, r.content)
        api.credentials(HTTP_AUTHORIZATION=f"Bearer {r.json()['tokens']['access_token']}")
        body = {
            "business": {"name": "Tariro Threads", "industry": "boutique", "tax_rate": "0.15"},
            "location": {"name": "Avondale"},
            "shops": [{"name": "Main"}, {"name": "Main"}],
        }
        self.assertEqual(api.post("/api/v1/onboarding", body).json()["error"]["code"], "email_not_verified")
        code = re.search(r"\d{6}", mail.outbox[0].body).group()
        wrong = "000000" if code != "000000" else "111111"
        self.assertEqual(api.post("/api/v1/auth/verify-email", {"code": wrong}).status_code, 422)
        self.assertEqual(api.post("/api/v1/auth/verify-email", {"code": code}).status_code, 200)
        r = api.post("/api/v1/onboarding", body)
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["business"]["code"], "TAR")
        self.assertEqual([s["code"] for s in api.get("/api/v1/shops").json()["results"]], ["MAIN", "MAIN2"])
        me = api.get("/api/v1/auth/me").json()
        self.assertEqual(me["memberships"][0]["role"], "owner")

    def test_verification_code_attempts_are_limited(self):
        with self.captureOnCommitCallbacks(execute=True):
            r = APIClient().post("/api/v1/auth/sign-up", {"name": "A", "email": "a@x.test", "password": PASSWORD})
        api = APIClient()
        api.credentials(HTTP_AUTHORIZATION=f"Bearer {r.json()['tokens']['access_token']}")
        code = re.search(r"\d{6}", mail.outbox[0].body).group()
        wrong = "000000" if code != "000000" else "111111"
        for _ in range(5):
            api.post("/api/v1/auth/verify-email", {"code": wrong})
        self.assertEqual(api.post("/api/v1/auth/verify-email", {"code": code}).status_code, 422)

    def test_weak_password_is_refused(self):
        r = APIClient().post("/api/v1/auth/sign-up", {"name": "A", "email": "a@x.test", "password": "password12"})
        self.assertEqual(r.status_code, 400)
        self.assertFalse(User.objects.exists())


class SessionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def login(self):
        r = APIClient().post("/api/v1/auth/login", {"email": self.w.user.email, "password": PASSWORD})
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()["tokens"]

    def refresh(self, token):
        return APIClient().post("/api/v1/auth/refresh", {"refresh_token": token})

    def test_wrong_password_and_unknown_email_look_the_same(self):
        a = APIClient().post("/api/v1/auth/login", {"email": self.w.user.email, "password": "nope"})
        b = APIClient().post("/api/v1/auth/login", {"email": "who@x.test", "password": "nope"})
        self.assertEqual((a.status_code, b.status_code), (401, 401))
        self.assertEqual(a.json()["error"]["message"], b.json()["error"]["message"])

    def test_tokens_are_stored_hashed(self):
        tokens = self.login()
        stored = AuthSession.objects.values_list("access_hash", "refresh_hash")
        self.assertNotIn(tokens["access_token"], str(list(stored)))

    def test_rotation_replaces_both_tokens(self):
        old = self.login()
        new = self.refresh(old["refresh_token"]).json()
        self.assertEqual(self.w.api(old["access_token"]).get("/api/v1/business").status_code, 401)
        self.assertEqual(self.w.api(new["access_token"]).get("/api/v1/business").status_code, 200)

    def test_replaying_a_rotated_refresh_token_revokes_the_session(self):
        old = self.login()
        new = self.refresh(old["refresh_token"]).json()
        self.assertEqual(self.refresh(old["refresh_token"]).status_code, 401)
        self.assertEqual(self.w.api(new["access_token"]).get("/api/v1/business").status_code, 401)
        self.assertEqual(self.refresh(new["refresh_token"]).status_code, 401)

    def test_expired_access_token(self):
        tokens = self.login()
        AuthSession.objects.update(access_expires_at=timezone.now() - timedelta(seconds=1))
        r = self.w.api(tokens["access_token"]).get("/api/v1/business")
        self.assertEqual((r.status_code, r.json()["error"]["code"]), (401, "session_expired"))

    def test_logout_and_remote_revocation(self):
        a, b = self.login(), self.login()
        api = self.w.api(a["access_token"])
        self.assertEqual(api.delete(f"/api/v1/auth/sessions/{b['session_id']}").status_code, 204)
        self.assertEqual(self.w.api(b["access_token"]).get("/api/v1/business").status_code, 401)
        api.post("/api/v1/auth/logout")
        self.assertEqual(api.get("/api/v1/business").status_code, 401)

    def test_password_reset_is_single_use_and_ends_sessions(self):
        tokens = self.login()
        with self.captureOnCommitCallbacks(execute=True):
            APIClient().post("/api/v1/auth/forgot-password", {"email": self.w.user.email})
            r = APIClient().post("/api/v1/auth/forgot-password", {"email": "who@x.test"})
        self.assertEqual((r.status_code, len(mail.outbox)), (202, 1))
        token = re.search(r"token=(\S+)", mail.outbox[0].body).group(1)
        body = {"token": token, "password": "another-long-secret"}
        self.assertEqual(APIClient().post("/api/v1/auth/reset-password", body).status_code, 204)
        self.assertEqual(APIClient().post("/api/v1/auth/reset-password", body).status_code, 422)
        self.assertEqual(self.w.api(tokens["access_token"]).get("/api/v1/business").status_code, 401)

    def test_expired_reset_token(self):
        with self.captureOnCommitCallbacks(execute=True):
            APIClient().post("/api/v1/auth/forgot-password", {"email": self.w.user.email})
        OneTimeToken.objects.update(expires_at=timezone.now())
        token = re.search(r"token=(\S+)", mail.outbox[0].body).group(1)
        r = APIClient().post("/api/v1/auth/reset-password", {"token": token, "password": "another-long-secret"})
        self.assertEqual(r.status_code, 422)


class EmployeeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def manager_api(self):
        user = User.objects.create_user("mgr@x.test", PASSWORD, name="Mgr")
        m = self.w.employee("Mgr", "manager")
        m.user = user
        m.save()
        from perus.accounts.services import open_session

        return m, self.w.api(open_session(user=user)[1]["access_token"])

    def test_invitation_flow(self):
        r = self.w.owner_api.post(
            "/api/v1/employees",
            {"name": "New", "email": "new@x.test", "role": "manager", "scope": "shop", "shops": [str(self.w.shop.pk)], "status": "invited"},
        )
        self.assertEqual(r.status_code, 201, r.content)
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.w.owner_api.post(f"/api/v1/employees/{r.json()['id']}/invite").status_code, 202)
        token = re.search(r"invitation=(\S+)", mail.outbox[0].body).group(1)
        r = APIClient().post("/api/v1/auth/accept-invitation", {"token": token, "password": PASSWORD})
        self.assertEqual(r.status_code, 200, r.content)
        api = self.w.api(r.json()["tokens"]["access_token"])
        self.assertEqual([s["name"] for s in api.get("/api/v1/shops").json()["results"]], ["Main"])

    def test_manager_cannot_escalate(self):
        me, api = self.manager_api()
        base = {"name": "X", "role": "cashier", "scope": "shop", "shops": [str(self.w.shop.pk)]}
        for change in (
            {"role": "owner"},
            {"permissions": ["pos.sell", "cloud.manage_settings"]},
            {"scope": "business"},
        ):
            self.assertEqual(api.post("/api/v1/employees", {**base, **change}).status_code, 403, change)
        # The other shop is outside the manager's scope, so its id is unknown to them.
        self.assertEqual(api.post("/api/v1/employees", {**base, "shops": [str(self.w.annex.pk)]}).status_code, 400)
        self.assertEqual(api.post("/api/v1/employees", base).status_code, 201)
        self.assertEqual(api.patch(f"/api/v1/employees/{me.pk}", {"permissions": []}).status_code, 403)
        self.assertEqual(api.patch(f"/api/v1/employees/{self.w.owner.pk}", {"name": "Z"}).status_code, 404)

    def test_last_owner_is_protected(self):
        other = Membership.objects.create(business=self.w.business, name="O2", role="owner", scope="business", permissions=self.w.owner.permissions)
        self.assertEqual(self.w.owner_api.patch(f"/api/v1/employees/{other.pk}", {"status": "suspended"}).status_code, 200)
        from perus.accounts.services import save_employee
        from perus.core.errors import DomainError

        with self.assertRaises(DomainError):
            save_employee(self.w.access, self.w.owner, role="cashier")

    def test_suspension_ends_sessions(self):
        self.assertEqual(self.w.till_api.get("/api/v1/business").status_code, 200)
        self.w.owner_api.patch(f"/api/v1/employees/{self.w.cashier.pk}", {"status": "suspended"})
        self.assertEqual(self.w.till_api.get("/api/v1/business").status_code, 401)

    def test_changes_are_audited_without_pins(self):
        self.w.owner_api.patch(f"/api/v1/employees/{self.w.cashier.pk}", {"pin": "9876"})
        event = AuditEvent.objects.filter(action="employee.updated").first()
        self.assertEqual(event.membership, self.w.owner)
        self.assertNotIn("9876", str(event.data))


class DeviceTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()

    def test_pairing_code_is_single_use(self):
        r = self.w.owner_api.post("/api/v1/devices", {"name": "T2", "shop": str(self.w.shop.pk)}).json()
        paired = APIClient().post("/api/v1/device/pair", {"pairing_code": r["pairing_code"].lower()})
        self.assertEqual(paired.status_code, 200, paired.content)
        self.assertEqual(APIClient().post("/api/v1/device/pair", {"pairing_code": r["pairing_code"]}).status_code, 422)
        api = self.w.api(paired.json()["device_token"], "Device")
        names = {e["name"] for e in api.get("/api/v1/pos/employees").json()}
        self.assertEqual(names, {"Cathy", "Sam"})

    def test_expired_pairing_code(self):
        r = self.w.owner_api.post("/api/v1/devices", {"name": "T2", "shop": str(self.w.shop.pk)}).json()
        Device.objects.filter(status="pending").update(pairing_expires_at=timezone.now())
        self.assertEqual(APIClient().post("/api/v1/device/pair", {"pairing_code": r["pairing_code"]}).status_code, 422)

    def test_revocation_cuts_off_the_till_at_once(self):
        self.assertEqual(self.w.owner_api.post(f"/api/v1/devices/{self.w.device.pk}/revoke").status_code, 200)
        self.assertEqual(self.w.till_api.get("/api/v1/business").status_code, 401)
        r = self.w.api(self.w.device_token, "Device").get("/api/v1/sync/pull")
        self.assertEqual((r.status_code, r.json()["error"]["code"]), (401, "device_revoked"))

    def test_token_rotation(self):
        old = self.w.api(self.w.device_token, "Device")
        new = old.post("/api/v1/device/rotate-token").json()["device_token"]
        self.assertEqual(old.get("/api/v1/pos/employees").status_code, 401)
        self.assertEqual(self.w.api(new, "Device").get("/api/v1/pos/employees").status_code, 200)

    def test_pin_lockout(self):
        api = self.w.api(self.w.device_token, "Device")
        body = {"employee_id": str(self.w.cashier.pk), "pin": "0000"}
        for _ in range(5):
            self.assertEqual(api.post("/api/v1/pos/login", body).json()["error"]["code"], "invalid_credentials")
        r = api.post("/api/v1/pos/login", {**body, "pin": "1111"})
        self.assertEqual((r.status_code, r.json()["error"]["code"]), (401, "pin_locked"))
        Membership.objects.update(pin_locked_until=timezone.now() - timedelta(seconds=1))
        self.assertEqual(api.post("/api/v1/pos/login", {**body, "pin": "1111"}).status_code, 200)

    def test_pin_only_works_on_permitted_tills(self):
        other, token = self.w.till(self.w.annex)
        r = self.w.api(token, "Device").post("/api/v1/pos/login", {"employee_id": str(self.w.cashier.pk), "pin": "1111"})
        self.assertEqual(r.status_code, 401)

    def test_bare_device_token_cannot_use_business_endpoints(self):
        self.assertEqual(self.w.api(self.w.device_token, "Device").get("/api/v1/products").status_code, 403)

    def test_only_permitted_staff_manage_devices(self):
        r = self.w.till_api.post("/api/v1/devices", {"name": "T", "shop": str(self.w.shop.pk)})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(devices._clean("ab-cd 12"), "ABCD12")

    def test_malformed_business_header(self):
        api = self.w.owner_api
        api._credentials["HTTP_X_BUSINESS_ID"] = "nonsense"
        self.assertEqual(api.get("/api/v1/business").status_code, 400)
        api._credentials["HTTP_X_BUSINESS_ID"] = str(uuid.uuid4())
        self.assertEqual(api.get("/api/v1/business").status_code, 403)
