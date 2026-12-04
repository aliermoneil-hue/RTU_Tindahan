# Adds the RTU Staff / Faculty office college so staff/faculty registrations
# can resolve a college during sign-up.
from django.db import migrations


def add_staff_faculty_college(apps, schema_editor):
    College = apps.get_model("accounts", "College")
    College.objects.get_or_create(
        name="RTU Staff / Faculty",
        defaults={
            "code": "RSF",
            "kind": "office",
            "sort_order": 60,
            "is_active": True,
        },
    )


def remove_staff_faculty_college(apps, schema_editor):
    College = apps.get_model("accounts", "College")
    College.objects.filter(name="RTU Staff / Faculty").delete()


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0008_add_suspended_until"),
    ]

    operations = [
        migrations.RunPython(add_staff_faculty_college, remove_staff_faculty_college),
    ]
