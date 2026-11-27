"""Login simples por usuario/senha (sem banco). Credenciais em PANEL_USER / PANEL_PASSWORD."""
from __future__ import annotations

import hashlib
import hmac

from django.conf import settings
from django.core import signing
from django.http import HttpResponse, HttpResponseRedirect
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_http_methods

COOKIE = "painel_sessao"
SALT = "painel-login-v1"
LIBERADOS = ("/login", "/logout", "/favicon.ico")


def _credenciais():
    return (
        (getattr(settings, "PANEL_USER", "") or "").strip(),
        (getattr(settings, "PANEL_PASSWORD", "") or "").strip(),
    )


def _seguro_igual(a, b):
    ha = hashlib.sha256((a or "").encode("utf-8")).digest()
    hb = hashlib.sha256((b or "").encode("utf-8")).digest()
    return hmac.compare_digest(ha, hb)


def login_ativo():
    user, senha = _credenciais()
    return bool(user and senha)


def _cookie_valido(request):
    raw = request.COOKIES.get(COOKIE)
    if not raw:
        return False
    try:
        dados = signing.loads(raw, salt=SALT, max_age=60 * 60 * 12)  # 12h
    except signing.BadSignature:
        return False
    user, _ = _credenciais()
    return isinstance(dados, dict) and dados.get("u") == user


def _marcar_login(resp, user):
    resp.set_cookie(
        COOKIE,
        signing.dumps({"u": user}, salt=SALT),
        max_age=60 * 60 * 12,
        httponly=True,
        samesite="Lax",
        secure=not settings.DEBUG,
    )
    return resp


def _pagina_login(erro=""):
    msg = f'<p class="erro">{erro}</p>' if erro else ""
    html = f"""<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Entrar | Painel de Manutenção</title>
  <style>
    :root {{ --verde:#00995d; --verde-escuro:#007a4a; --fundo:#eef3f0; --texto:#1a2e24; }}
    * {{ box-sizing:border-box; }}
    body {{ margin:0; min-height:100vh; display:grid; place-items:center;
      font-family:Segoe UI, system-ui, sans-serif; color:var(--texto);
      background: radial-gradient(1200px 600px at 10% -10%, #cdeadc 0%, transparent 55%),
                  radial-gradient(900px 500px at 100% 0%, #d7ebe1 0%, transparent 50%),
                  var(--fundo); }}
    .card {{ width:min(400px, 92vw); background:#fff; border-radius:16px; padding:28px 26px 24px;
      box-shadow:0 18px 50px rgba(0,70,40,.12); border:1px solid #d7e6dd; }}
    .marca {{ font-weight:700; letter-spacing:.02em; margin-bottom:6px; }}
    .marca span {{ color:var(--verde); }}
    h1 {{ font-size:1.25rem; margin:0 0 6px; }}
    p.leg {{ margin:0 0 18px; color:#4d6358; font-size:.92rem; }}
    label {{ display:block; font-size:.85rem; margin:0 0 6px; color:#355044; }}
    input {{ width:100%; padding:11px 12px; border:1px solid #c5d6cc; border-radius:10px;
      font-size:1rem; margin-bottom:14px; }}
    input:focus {{ outline:2px solid #9fd4b8; border-color:var(--verde); }}
    button {{ width:100%; border:0; border-radius:10px; padding:12px 14px; font-size:1rem;
      font-weight:600; color:#fff; background:linear-gradient(180deg, var(--verde), var(--verde-escuro));
      cursor:pointer; }}
    button:hover {{ filter:brightness(1.05); }}
    .erro {{ background:#fde8e8; color:#8a1f1f; border:1px solid #f2bcbc; border-radius:10px;
      padding:10px 12px; margin:0 0 14px; font-size:.9rem; }}
  </style>
</head>
<body>
  <form class="card" method="post" action="/login">
    <div class="marca">unimed <span>Maceió</span></div>
    <h1>Painel de Manutenção</h1>
    <p class="leg">Acesso restrito. Informe usuário e senha.</p>
    {msg}
    <label for="usuario">Usuário</label>
    <input id="usuario" name="usuario" autocomplete="username" required autofocus>
    <label for="senha">Senha</label>
    <input id="senha" name="senha" type="password" autocomplete="current-password" required>
    <button type="submit">Entrar</button>
  </form>
</body>
</html>"""
    return HttpResponse(html)


@require_http_methods(["GET", "POST"])
def login_view(request):
    if not login_ativo():
        return HttpResponseRedirect("/")
    if request.method == "GET":
        if _cookie_valido(request):
            return HttpResponseRedirect("/")
        return _pagina_login()

    user_ok, senha_ok = _credenciais()
    user = (request.POST.get("usuario") or "").strip()
    senha = request.POST.get("senha") or ""
    if not (_seguro_igual(user, user_ok) and _seguro_igual(senha, senha_ok)):
        return _pagina_login("Usuário ou senha inválidos.")

    nxt = request.GET.get("next") or "/"
    if not url_has_allowed_host_and_scheme(nxt, allowed_hosts={request.get_host()}, require_https=request.is_secure()):
        nxt = "/"
    resp = HttpResponseRedirect(nxt)
    return _marcar_login(resp, user_ok)


@require_http_methods(["GET", "POST"])
def logout_view(request):
    resp = HttpResponseRedirect("/login")
    resp.delete_cookie(COOKIE)
    return resp


class AuthMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not login_ativo():
            return self.get_response(request)
        path = request.path or "/"
        if path == "/login" or path.startswith("/logout") or path in LIBERADOS:
            return self.get_response(request)
        if _cookie_valido(request):
            return self.get_response(request)
        if path.startswith("/proxy/") or path.startswith("/local/"):
            return HttpResponse('{"erro":"Nao autenticado."}', status=401, content_type="application/json")
        destino = "/login"
        if path and path != "/":
            destino = "/login?next=" + path
        return HttpResponseRedirect(destino)
