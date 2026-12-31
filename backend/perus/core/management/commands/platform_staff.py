"""Lets a person run the platform console: plans, invoices, support, announcements.

    python manage.py platform_staff person@example.com            asks for a password if the account is new
    python manage.py platform_staff person@example.com --remove   takes the right away; the account stays
"""

from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone

from perus.accounts.models import User


class Command(BaseCommand):
    help = "Give or take away access to the platform console."

    def add_arguments(self, parser):
        parser.add_argument("email")
        parser.add_argument("--name", default="")
        parser.add_argument("--remove", action="store_true")

    def handle(self, *args, email, name, remove, **options):
        email = email.strip().lower()
        user = User.objects.filter(email=email).first()
        if remove:
            if not user or not user.is_platform_staff:
                raise CommandError(f"{email} is not platform staff.")
            user.is_platform_staff = False
            user.save(update_fields=["is_platform_staff"])
            self.stdout.write(f"{email} is no longer platform staff.")
            return
        if user:
            if not user.is_active:
                raise CommandError(f"{email} is switched off.")
        else:
            user = self.create(email, name)
        with transaction.atomic():
            user.is_platform_staff = True
            # Whoever can run commands on the server vouches for the address.
            user.email_verified_at = user.email_verified_at or timezone.now()
            user.save(update_fields=["is_platform_staff", "email_verified_at"])
        self.stdout.write(f"{email} is platform staff. They sign in to Perus Cloud and open /platform.")

    def create(self, email, name):
        try:
            validate_email(email)
        except ValidationError:
            raise CommandError(f"{email} is not an email address.") from None
        password = getpass("New password: ")
        if password != getpass("Again: "):
            raise CommandError("The two are not the same.")
        try:
            validate_password(password)
        except ValidationError as exc:
            raise CommandError(" ".join(exc.messages)) from None
        return User.objects.create_user(email, password, name=name or email.split("@")[0])
