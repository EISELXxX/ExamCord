from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('learning', '0013_social')]
    operations = [
        migrations.AddField(model_name='studysettings', name=name, field=models.JSONField(default=dict, blank=True))
        for name in ('intake', 'placements')
    ]
