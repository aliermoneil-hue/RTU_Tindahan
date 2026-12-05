from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("messaging", "0004_map_report_statuses_to_the_srs"),
        ("store", "0006_ticket_time_window"),
    ]

    operations = [
        migrations.AddField(
            model_name="conversation",
            name="official_ticket",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="conversations",
                to="store.officialticket",
            ),
        ),
    ]
