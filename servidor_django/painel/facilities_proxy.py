"""Encaminha /facilities/* para o Facilities em 127.0.0.1:18003.

Na rede do hospital a porta 8002 ja funciona (este painel).
Use: http://SEU_IP:8002/facilities/
"""

from __future__ import annotations

import urllib.error
import urllib.request
from http.cookies import SimpleCookie

from django.http import HttpResponse, HttpResponseRedirect

FACILITIES_UPSTREAM = "http://127.0.0.1:18003"


def _aplicar_set_cookies(destino: HttpResponse, origem) -> None:
    """Repassa todos os Set-Cookie do upstream (urllib so expoe via get_all)."""
    cookies: list[str] = []
    headers = getattr(origem, "headers", None)
    if headers is not None and hasattr(headers, "get_all"):
        cookies = headers.get_all("Set-Cookie") or []
    elif headers is not None and headers.get("Set-Cookie"):
        cookies = [headers.get("Set-Cookie")]

    for raw in cookies:
        jar = SimpleCookie()
        jar.load(raw)
        for nome, morsel in jar.items():
            destino.set_cookie(
                nome,
                morsel.value,
                max_age=int(morsel["max-age"]) if morsel["max-age"] else None,
                path=morsel["path"] or "/",
                domain=morsel["domain"] or None,
                secure=bool(morsel["secure"]),
                httponly=bool(morsel["httponly"]),
                samesite=morsel["samesite"] or None,
            )


def facilities_proxy(request, resto: str = ""):
    # /facilities  -> /facilities/
    if resto in (None, "") and not request.path.endswith("/"):
        qs = request.META.get("QUERY_STRING", "")
        destino = "/facilities/" + (f"?{qs}" if qs else "")
        return HttpResponseRedirect(destino)

    caminho = (resto or "").lstrip("/")
    # Mantem o prefixo /facilities no upstream (bate com o base do Vite)
    if caminho:
        url = f"{FACILITIES_UPSTREAM}/facilities/{caminho}"
    else:
        url = f"{FACILITIES_UPSTREAM}/facilities/"

    qs = request.META.get("QUERY_STRING", "")
    if qs:
        url = f"{url}?{qs}"

    headers = {}
    content_type = request.META.get("CONTENT_TYPE")
    if content_type:
        headers["Content-Type"] = content_type
    cookie = request.META.get("HTTP_COOKIE")
    if cookie:
        headers["Cookie"] = cookie
    csrf = request.META.get("HTTP_X_CSRFTOKEN")
    if csrf:
        headers["X-CSRFToken"] = csrf
    origin = request.META.get("HTTP_ORIGIN")
    if origin:
        headers["Origin"] = origin
    else:
        host = request.META.get("HTTP_HOST")
        if host:
            headers["Origin"] = f"http://{host}"
    referer = request.META.get("HTTP_REFERER")
    if referer:
        headers["Referer"] = referer

    body = request.body if request.method not in ("GET", "HEAD") else None
    req = urllib.request.Request(url, data=body, headers=headers, method=request.method)

    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            payload = resp.read()
            saida = HttpResponse(
                payload,
                status=resp.status,
                content_type=resp.headers.get("Content-Type"),
            )
            _aplicar_set_cookies(saida, resp)
            for nome in ("Cache-Control", "Content-Disposition"):
                valor = resp.headers.get(nome)
                if valor:
                    saida[nome] = valor
            return saida
    except urllib.error.HTTPError as e:
        detalhe = e.read()
        saida = HttpResponse(
            detalhe,
            status=e.code,
            content_type=e.headers.get("Content-Type", "text/plain"),
        )
        _aplicar_set_cookies(saida, e)
        return saida
    except Exception as e:
        return HttpResponse(
            "Facilities indisponivel.\n\n"
            "No PC do Arthur, deixe rodando:\n"
            "  backend> python manage.py runserver 127.0.0.1:18003\n\n"
            f"Detalhe: {e}",
            status=502,
            content_type="text/plain; charset=utf-8",
        )
