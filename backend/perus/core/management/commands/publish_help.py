"""Puts the guides that come with Perus in the help pages. Guides that exist are left as the staff wrote them."""

from pathlib import Path

from django.core.management.base import BaseCommand

from perus.support.models import Article

FOLDER = Path(__file__).resolve().parents[3] / "support/articles"


def read(path):
    head, body = path.read_text(encoding="utf-8").replace("\r\n", "\n").split("\n\n", 1)
    return dict(line.split(": ", 1) for line in head.splitlines()) | {"body": body.strip()}


class Command(BaseCommand):
    help = "Add the guides that come with Perus. Existing ones are not changed unless --replace is given."

    def add_arguments(self, parser):
        parser.add_argument("--replace", action="store_true", help="Put the original text back")

    def handle(self, *args, replace=False, **options):
        for path in sorted(FOLDER.glob("*.txt")):
            values = {**read(path), "is_published": True}
            if replace:
                Article.objects.update_or_create(slug=path.stem, defaults=values)
            else:
                Article.objects.get_or_create(slug=path.stem, defaults=values)
