import base64
from io import BytesIO
from datetime import timedelta

from PIL import Image
from django.test import Client, TestCase
from django.utils import timezone

from .models import BetaAccess, SocialProfile
from .views import session_tag


class SocialTests(TestCase):
    def setUp(self):
        self.clients = [Client(), Client(), Client()]
        self.people = []
        for i, client in enumerate(self.clients):
            account, _ = BetaAccess.issue("Student" + str(i), "infomat")
            client.force_login(account.user)
            self.people.append(self.call(i)["me"])

    def call(self, i, action="pulse", expected=200, **fields):
        client = self.clients[i]
        response = client.post("/api/v1/social/", {"action": action, **fields}, content_type="application/json",
                               HTTP_X_ORBIT_SESSION=session_tag(client.session.session_key))
        self.assertEqual(response.status_code, expected, response.content[:160])
        return response.json()

    def test_private_by_default_and_two_way_consent(self):
        a, b, c = self.people
        self.call(0, "invite", handle=b["handle"])
        self.assertEqual(set(self.call(1)["people"][0]), {"relation", "handle", "key"})
        self.call(0, "accept", 409, key=b["key"])
        self.call(2, "accept", 409, key=a["key"])
        self.call(1, "accept", key=a["key"])
        self.call(0, activity="exam")
        peer = self.call(1, view=a["key"])["people"][0]
        self.assertFalse(peer["activity"])
        for field in ("email", "session", "id", "stats", "track", "subject", "mode"):
            self.assertNotIn(field, peer)
        self.assertEqual(self.call(2, view=a["key"])["people"], [])
        self.call(0, "edit", **{**a, "shareActivity": True, "shareStats": True, "activity": "cards", "scene": 10})
        peer = self.call(1, view=a["key"])["people"][0]
        self.assertEqual(peer["activity"], "cards")
        self.assertEqual(peer["scene"], 10)
        self.assertEqual(peer["stats"]["completed"], 0)
        self.call(0, "mode", mode="invisible")
        peer = self.call(1)["people"][0]
        self.assertEqual(peer["status"], "offline")
        self.assertNotIn("minutes", peer)
        self.call(0, "mode", mode="busy")
        self.assertEqual(self.call(1)["people"][0]["status"], "busy")
        SocialProfile.objects.filter(public_id=a["key"]).update(seen=timezone.now()-timedelta(minutes=4))
        self.assertEqual(self.call(1)["people"][0]["status"], "offline")
        self.call(1, "block", key=a["key"])
        self.assertEqual(self.call(0)["people"], [])
        self.call(0, "invite", 404, handle=b["handle"])
        self.call(1, "unblock", key=a["key"])
        self.call(0, "invite", handle=b["handle"])
        self.call(0, "cancel", key=b["key"])
        self.assertEqual(self.call(1)["people"], [])

    def test_profile_validation_and_upload(self):
        a, b, _ = self.people
        self.call(0, "edit", 400, **{**a, "scene": 11})
        self.call(0, "edit", 409, **{**a, "handle": b["handle"].upper()})
        self.call(0, "edit", 400, **{**a, "banner": "not an image"})
        out = BytesIO()
        Image.new("RGB", (240, 240)).save(out, "PNG")
        a["avatar"] = base64.b64encode(out.getvalue()).decode()
        saved = self.call(0, "edit", **a)["me"]
        self.assertTrue(saved["avatar"].startswith("data:image/webp;"))
        self.assertNotIn("avatar", self.call(0, known={a["key"]: saved["revision"]})["me"])
        self.call(0, "edit", 409, **a)
        self.call(1, "edit", **{**b, "allowRequests": False})
        self.call(0, "invite", 404, handle=b["handle"])
        self.call(0, "invite", 404, handle=a["handle"])
        self.call(0, "pulse", 403, ownerId=999999)
