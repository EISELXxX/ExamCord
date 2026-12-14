from django.test import TestCase
from django.utils import timezone

from . import models as m
from .growth import rewards, evidence
from .views import session_tag


class GrowthTests(TestCase):
    def test_pins_are_earned(self):
        user = m.BetaAccess.issue("Pilot", "chem_bio")[0].user
        self.client.force_login(user)
        def pin(pins):
            return self.client.post("/api/v1/social/", {"action":"showcase","pins":pins},
                content_type="application/json", HTTP_X_ORBIT_SESSION=session_tag(self.client.session.session_key))
        self.assertEqual(pin(["month"]).status_code, 400)
        self.assertEqual(pin(["beta","beta"]).status_code, 400)
        self.assertEqual(pin(["beta"]).json()["me"]["pins"], ["beta"])
        self.assertEqual(pin([]).json()["me"]["pins"], [])

    def test_no_farming_and_no_assisted_evidence(self):
        user = m.BetaAccess.issue("Pilot", "infomat")[0].user
        q = dict(id=1, topic=1, family="one", assisted=True, kind="single", text="x", context="",
                 options=[], pairs=[], explanation="", correct=["a"])
        for _ in range(3):
            a = m.Attempt.objects.create(user=user,subject_id="informatics",questions=[q],mode="quiz",
                answers={"1":["a"]}, outcome={"1":[1,1]},finished_at=timezone.now())
        g = rewards(user)
        self.assertEqual((g["xp"],g["streak"],g["badges"]["quiz"]), (5,1,[1,3]))
        result = {"items":[{"score":0,"maxScore":1}]}
        self.assertEqual(evidence([a],[result],[{"id":1}]), [])
        q["assisted"] = False
        self.assertEqual(evidence([a,a],[result,result],[{"id":1}])[0]["n"],1)
        self.assertEqual(evidence([a],[result],[{"id":2}]), [])
