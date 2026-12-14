import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pypdfium2 as pdf
from django.test import TestCase

from .models import BetaAccess


class LibraryTests(TestCase):
    def test_scope_and_pages(self):
        url = "/api/v1/books/"
        with TemporaryDirectory() as temp, patch("learning.books.ROOT", Path(temp)):
            folder = Path(temp)
            doc = pdf.PdfDocument.new()
            doc.new_page(120, 170).close()
            doc.save(folder / "book.pdf")
            doc.close()
            (folder / "library.json").write_text(json.dumps([
                {"id": 42, "pages": 1, "file": "book.pdf", "toc": []}
            ]))
            self.assertEqual(self.client.get(url).status_code, 401)
            self.client.force_login(BetaAccess.issue("Other", "chem_bio")[0].user)
            self.assertEqual(self.client.get(url+"42/1/").status_code, 403)
            self.client.force_login(BetaAccess.issue("Reader", "infomat")[0].user)
            self.assertNotIn("file", self.client.get(url).json()["books"][0])
            for suffix in ("42/0/", "42/2/", "43/1/"):
                self.assertEqual(self.client.get(url+suffix).status_code, 404)
            page = self.client.get(url+"42/1/?cover=1")
            self.assertEqual(page["Content-Type"], "image/jpeg")
            self.assertIn("no-store", page["Cache-Control"])
