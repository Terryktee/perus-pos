from django.core.management import call_command
from django.test import TestCase

from perus.core.testing import World
from perus.support.models import Article


class HelpTests(TestCase):
    def test_guides_are_published_once_and_edits_survive(self):
        call_command("publish_help")
        w = World()
        found = w.owner_api.get("/api/v1/help-articles?page_size=100").json()
        self.assertGreaterEqual(found["count"], 12)
        self.assertEqual({a.kind for a in Article.objects.all()}, set(Article.Kind.values))
        self.assertEqual(w.owner_api.get("/api/v1/help-articles?search=printer").json()["results"][0]["topic"][:8], "Printers")
        Article.objects.filter(slug="no-internet").update(title="Ours")
        call_command("publish_help")
        self.assertEqual(Article.objects.get(slug="no-internet").title, "Ours")
        call_command("publish_help", replace=True)
        self.assertNotEqual(Article.objects.get(slug="no-internet").title, "Ours")
