from django.conf import settings
from django.contrib import admin
from django.http import FileResponse, HttpResponse, JsonResponse
from django.urls import include, path, re_path
from django.views.csrf import csrf_failure
from django.views.decorators.http import require_safe


def csrf_error(request, reason=""):
    if request.path.startswith("/api/"):
        return JsonResponse({"error": "forbidden"}, status=403)
    return csrf_failure(request, reason=reason)


@require_safe
def frontend(request):
    index = settings.DIST_DIR / "index.html"
    if not index.is_file():
        return HttpResponse("Сборка интерфейса ещё не готова.", status=503)
    return FileResponse(index.open("rb"), content_type="text/html; charset=utf-8",
                        headers={"Cache-Control": "no-cache"})


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/v1/", include("learning.urls")),
    re_path(r"^(?!(?:api|admin|static|assets)(?:/|$))[^.]*$", frontend),
]
