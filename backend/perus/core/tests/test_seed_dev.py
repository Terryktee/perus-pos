import tempfile
from io import StringIO

from django.core.management import call_command
from django.test import TestCase, override_settings

from perus.catalog.models import Product


class SeedDevTests(TestCase):
    def test_products_have_pictures_and_older_data_gets_them_too(self):
        with tempfile.TemporaryDirectory() as folder, override_settings(DEV=True, MEDIA_ROOT=folder):
            call_command("seed_dev", stdout=StringIO())
            bread = Product.objects.get(name="Lobels White Bread 700g")
            self.assertTrue(bread.image.name.endswith(".webp"))
            self.assertGreater(bread.image.size, 1000)
            self.assertEqual(
                set(Product.objects.filter(image="").values_list("business__industry", flat=True)), {"boutique"}
            )

            Product.objects.filter(pk=bread.pk).update(image="")
            others = dict(Product.objects.exclude(pk=bread.pk).values_list("pk", "image"))
            call_command("seed_dev", "--if-empty", stdout=StringIO())
            bread.refresh_from_db()
            self.assertTrue(bread.image)
            self.assertEqual(dict(Product.objects.exclude(pk=bread.pk).values_list("pk", "image")), others)
