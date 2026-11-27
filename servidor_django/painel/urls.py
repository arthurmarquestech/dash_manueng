from pathlib import Path

from django.conf import settings
from django.http import Http404
from django.urls import path, re_path
from django.views.static import serve

from . import auth, views
from .facilities_proxy import facilities_proxy


def _pasta_publica() -> Path:
    """Localiza app/public mesmo com Root Directory = servidor_django no Render."""
    override = getattr(settings, "PANEL_PUBLIC", None)
    candidatos = []
    if override:
        candidatos.append(Path(override))
    base = Path(settings.BASE).resolve()
    raiz = Path(settings.RAIZ).resolve()
    aqui = Path(__file__).resolve().parent
    candidatos.extend([
        base / "public",
        raiz / "app" / "public",
        base.parent / "app" / "public",
        aqui.parent.parent / "app" / "public",
        aqui.parent / "public",
    ])
    for pasta in aqui.parents:
        candidatos.append(pasta / "app" / "public")
        candidatos.append(pasta / "public")
    vistos = set()
    for cand in candidatos:
        try:
            cand = cand.resolve()
        except OSError:
            continue
        key = str(cand)
        if key in vistos:
            continue
        vistos.add(key)
        if (cand / "index.html").is_file():
            return cand
    return (raiz / "app" / "public").resolve()


PUBLICO = _pasta_publica()


def arquivo_publico(request, caminho=""):
    if not caminho or caminho.endswith("/"):
        caminho = (caminho or "") + "index.html"
    if not (PUBLICO / "index.html").is_file():
        raise Http404(
            "Arquivos do painel nao encontrados em %s. "
            "No Render, use Build Command que copia app/public." % PUBLICO
        )
    return serve(request, caminho, document_root=str(PUBLICO))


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
