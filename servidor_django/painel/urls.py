from django.conf import settings
from django.urls import path, re_path
from django.views.static import serve

from . import auth, views
from .facilities_proxy import facilities_proxy

# O nginx entregava app/public. No runserver / Render o proprio Django faz isso.
PUBLICO = settings.RAIZ / "app" / "public"


def arquivo_publico(request, caminho=""):
    if not caminho or caminho.endswith("/"):
        caminho = caminho + "index.html"
    return serve(request, caminho, document_root=PUBLICO)


urlpatterns = [
    path("login", auth.login_view),
    path("logout", auth.logout_view),
    re_path(r"^proxy/(?P<resto>.*)$", views.proxy),
    path("local/config", views.config),
    path("local/prefs", views.prefs),
    # Facilities local (se estiver rodando); na nuvem costuma responder 502.
    re_path(r"^facilities(?:/(?P<resto>.*))?$", facilities_proxy),
    re_path(r"^(?P<caminho>.*)$", arquivo_publico),
]
