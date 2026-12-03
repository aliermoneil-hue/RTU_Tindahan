"""Retire the Ready for Meet-up step.

An accepted order is already the order awaiting pickup, so "ready" only split
one order across two tabs. Existing rows fold back into Accepted.
"""

from django.db import migrations, models


def fold_ready_into_accepted(apps, schema_editor):
    Order = apps.get_model("orders", "Order")
    Order.objects.filter(status="ready").update(status="accepted")


def noop(apps, schema_editor):
    """There is nothing to restore: accepted was already a valid status."""


class Migration(migrations.Migration):
    dependencies = [
        ("orders", "0006_order_proof_at_order_proof_photo_and_more"),
    ]

    operations = [
        migrations.RunPython(fold_ready_into_accepted, noop),
        migrations.AlterField(
            model_name="order",
            name="status",
            field=models.CharField(
                choices=[
                    ("requested", "Requested"),
                    ("accepted", "Accepted"),
                    ("declined", "Declined"),
                    ("completed", "Completed"),
                    ("cancelled", "Cancelled"),
                ],
                db_index=True,
                default="requested",
                max_length=12,
            ),
        ),
    ]
