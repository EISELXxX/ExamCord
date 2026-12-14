"""Local book shelf. Serve only one rendered page after checking course access."""
import json
from io import BytesIO
from threading import Lock

from django.conf import settings
from django.http import Http404, HttpResponse, JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET

from .access import COURSE, CourseAccess

ROOT = settings.BASE_DIR.parents[1] / ".local/books/Informatika-5-11"
_pdf_lock = Lock()


@never_cache
@require_GET
def books(request, book=None, page=None):
    if not request.user.is_authenticated:
        return JsonResponse({"error": "auth"}, status=401)
    if CourseAccess.for_user(request.user).subject != COURSE:
        return JsonResponse({"error": "forbidden"}, status=403)
    index = ROOT / "library.json"
    if not index.is_file():
        raise Http404
    catalog = json.loads(index.read_text("utf8"))
    if book is None:
        return JsonResponse({"books": [{k: v for k, v in row.items() if k != "file"} for row in catalog]})
    row = next((r for r in catalog if r["id"] == book), None)
    if not row or not 1 <= page <= row["pages"]:
        raise Http404
    source = (ROOT / row["file"]).resolve()
    if not source.is_relative_to(ROOT.resolve()) or source.suffix != ".pdf" or not source.is_file():
        raise Http404
    import pypdfium2 as pdf
    # PDFium is process-global and cannot be called concurrently.
    with _pdf_lock:
        doc = pdf.PdfDocument(source)
        try:
            sheet = doc[page-1]
            size = 360 if request.GET.get("cover") == "1" else 2000
            bitmap = sheet.render(scale=size / max(sheet.get_size()))
            image = bitmap.to_pil().convert("RGB")
        finally:
            doc.close()
    buf = BytesIO()
    image.save(buf, format="JPEG", quality=89)
    return HttpResponse(buf.getvalue(), content_type="image/jpeg")
