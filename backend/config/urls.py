from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path, re_path

from config.views import api_root, health, stats

from apps.catalog.media import serve_media  # noqa: E402  (media gate)

urlpatterns = [
    path("", api_root, name="api-root"),
    path("health/", health, name="health"),
    path("api/v1/stats/", stats, name="api-stats"),
    path("admin/", admin.site.urls),
    # Exact /api/v1/ shows the index; sub-paths go to the app routers.
    path("api/v1/", api_root, name="api-v1-root"),
    path("api/v1/", include("apps.accounts.urls")),
    path("api/v1/", include("apps.catalog.urls")),
    path("api/v1/", include("apps.store.urls")),
    path("api/v1/", include("apps.orders.urls")),
    path("api/v1/", include("apps.messaging.urls")),
    path("api/v1/", include("apps.favorites.urls")),
    path("api/v1/", include("apps.reviews.urls")),
    path("api/v1/", include("apps.forum.urls")),
    path("api/v1/", include("apps.appeals.urls")),
    path("api/v1/", include("apps.screening.urls")),
    path("api/v1/", include("apps.notifications.urls")),
    path("api/v1/", include("apps.audit.urls")),
]

# `static()` is a no-op when DEBUG is off, which would leave every uploaded
# listing photo as a 404 on the deployed site. The tunnel forwards /media/
# straight to this process, so it is served here — and, since it is served here,
# this is also the only place that can decide who may look at what. See
# apps/catalog/media.py: an approved listing's photo is public and cached for a
# week (that is what makes `next/image` work), anything else needs the seller, a
# moderator, or an administrator.
urlpatterns += [
    re_path(r"^media/(?P<path>.*)$", serve_media),
]
