import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone

from perus.accounts.models import User
from perus.accounts.services import open_session
from perus.core.testing import World
from perus.notifications.models import Notification, QueuedEmail
from perus.notifications.services import publish_due, send_emails
from perus.support.models import Article, Attachment, Incident

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


class SupportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.w = World()
        cls.staff = User.objects.create_user("staff@perus.test", "correct-horse-battery", name="Staff", is_platform_staff=True, email_verified_at=timezone.now())

    def setUp(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder, ignore_errors=True)
        override = override_settings(PRIVATE_MEDIA_ROOT=folder)
        override.enable()
        self.addCleanup(override.disable)
        self.api = self.w.api(open_session(user=self.staff)[1]["access_token"])

    def ticket(self, api=None, status=201, files=None, **kw):
        body = {"subject": "Printer", "body": "It does not print", **kw}
        extra = {"format": "multipart"} if files else {}
        r = (api or self.w.owner_api).post("/api/v1/support-tickets", {**body, **({"files": files} if files else {})}, **extra)
        self.assertEqual(r.status_code, status, r.content)
        return r.json()

    def test_conversation(self):
        t = self.ticket()
        url, staff_url = f"/api/v1/support-tickets/{t['id']}", f"/api/v1/platform/tickets/{t['id']}"
        self.api.post(f"{staff_url}/reply", {"body": "Checked the logs", "internal": True})
        self.assertEqual(self.w.owner_api.get(url).json()["status"], "open")
        self.api.post(f"{staff_url}/reply", {"body": "Try turning it off"})
        seen = self.w.owner_api.get(url).json()
        self.assertEqual((seen["status"], [m["body"] for m in seen["messages"]]), ("waiting", ["It does not print", "Try turning it off"]))
        self.assertEqual(self.w.owner_api.post(f"{url}/reply", {"body": "Still broken"}).json()["status"], "open")
        self.assertEqual(self.api.patch(staff_url, {"status": "resolved"}).status_code, 422)
        r = self.api.patch(staff_url, {"status": "resolved", "resolution": "New cable", "assignee": str(self.staff.pk)})
        self.assertEqual((r.status_code, len(r.json()["events"])), (200, 3))
        self.assertEqual(Notification.objects.filter(kind="support").count(), 2)

    def test_attachments_are_checked_and_private(self):
        self.ticket(files=[SimpleUploadedFile("evil.html", b"<script>")], status=422)
        self.ticket(files=[SimpleUploadedFile("fake.png", b"<script>")], status=422)
        t = self.ticket(files=[SimpleUploadedFile("shot.png", PNG)])
        a = Attachment.objects.get()
        url = f"/api/v1/support-tickets/{t['id']}/attachments/{a.pk}"
        r = self.w.owner_api.get(url)
        self.assertEqual(b"".join(r.streaming_content), PNG)
        self.assertIn("attachment", r["Content-Disposition"])
        self.assertEqual(World("Other Shop").owner_api.get(url).status_code, 404)

    def test_staff_see_their_own_tickets_only(self):
        t = self.ticket()
        self.assertEqual(self.w.till_api.get("/api/v1/support-tickets").json()["count"], 0)
        self.assertEqual(self.w.till_api.get(f"/api/v1/support-tickets/{t['id']}").status_code, 404)
        self.ticket(self.w.till_api)
        self.assertEqual(self.w.owner_api.get("/api/v1/support-tickets").json()["count"], 2)

    def test_public_help_and_status(self):
        Article.objects.create(slug="a", kind="faq", title="A", body="b", is_published=True)
        Article.objects.create(slug="b", kind="faq", title="Draft", body="b", is_published=False)
        self.assertEqual(self.w.api().get("/api/v1/help-articles").json()["count"], 1)
        self.assertEqual(self.w.api().get("/api/v1/help-articles/b").status_code, 404)
        self.assertEqual(self.w.api().get("/api/v1/system-status").json()["status"], "operational")
        Incident.objects.create(title="Slow", body="x", impact="degraded", starts_at=timezone.now())
        self.assertEqual(self.w.api().get("/api/v1/system-status").json()["status"], "degraded")

    def test_announcements_respect_preferences(self):
        self.w.owner_api.patch("/api/v1/notification-preferences", {"product_announcements": False})
        for category in ("feature", "maintenance"):
            r = self.api.post("/api/v1/platform/announcements", {"title": category, "body": "b", "category": category, "by_email": True, "publish_at": timezone.now().isoformat()})
            self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(publish_due(), 2)
        self.assertEqual(publish_due(), 0)
        rows = self.w.owner_api.get("/api/v1/notifications?read_at__isnull=true").json()["results"]
        self.assertEqual([r["title"] for r in rows], ["maintenance"])
        self.w.owner_api.post("/api/v1/notifications/read-all")
        self.assertEqual(self.w.owner_api.get("/api/v1/notifications?read_at__isnull=true").json()["count"], 0)
        self.assertEqual(send_emails(), 1)
        self.assertIsNotNone(QueuedEmail.objects.get().sent_at)
