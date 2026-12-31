from io import StringIO
from unittest.mock import patch

from django.core.management import CommandError, call_command
from django.test import TestCase
from rest_framework.test import APIClient

from perus.accounts.models import User

ASK = "perus.core.management.commands.platform_staff.getpass"
PASSWORD = "correct-horse-battery"


class PlatformStaffTests(TestCase):
    def run_it(self, *args):
        call_command("platform_staff", *args, stdout=StringIO())

    def test_a_new_person_can_sign_in_and_publish_a_plan(self):
        with patch(ASK, return_value=PASSWORD):
            self.run_it("First@Perus.test")
        api = APIClient()
        r = api.post("/api/v1/auth/login", {"email": "first@perus.test", "password": PASSWORD}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(User.objects.get(email="first@perus.test").is_platform_staff)
        api.credentials(HTTP_AUTHORIZATION=f"Bearer {r.json()['tokens']['access_token']}")
        self.assertEqual(api.get("/api/v1/platform/plans").status_code, 200)
        self.run_it("first@perus.test", "--remove")
        self.assertEqual(api.get("/api/v1/platform/plans").status_code, 403)

    def test_a_weak_password_or_a_wrong_address_makes_nothing(self):
        for email, password in (("a@perus.test", "12345678"), ("nobody", PASSWORD)):
            with patch(ASK, return_value=password), self.assertRaises(CommandError):
                self.run_it(email)
        self.assertFalse(User.objects.exists())
