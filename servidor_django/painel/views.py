"""Mesmas rotas do servidor.ps1: /proxy/..., /local/config e /local/prefs."""
import functools
import json
import os
import re
import threading
import urllib.error
import urllib.request

from django.conf import settings
from django.http import HttpResponse, JsonResponse

# Token de cada endpoint conhecido. Endpoints novos usam o cabecalho X-Gt-Token.
TOKEN_POR_ENDPOINT = {
    "listagem_analitica_das_os": "API_PBI_REL_OS_ANALITICO",
    "equipamentos": "API_PBI_REL_EQUIPAMENTOS",
    "cronograma": "API_PBI_REL_CRONO_MANU",
    "tipo_manutencao": "API_PBI_TIP_MANU",
}

RE_TOKEN = re.compile(r"^API_PBI_[A-Z0-9_]+$")
RE_VALOR_TOKEN = re.compile(r"^[A-Za-z0-9\-_\.]+$")
RE_CAMINHO = re.compile(r"^/api/pbi/v1/[A-Za-z0-9_\-/]+$")
RE_HOST = re.compile(r"^[A-Za-z0-9\.\-]+(:\d+)?$")

_trava = threading.Lock()


# ---------------------------------------------------------------- utilitarios

def _json(objeto, status=200):
    resp = JsonResponse(objeto, status=status, json_dumps_params={"ensure_ascii": False})
    resp["Cache-Control"] = "no-store"
    resp["X-Content-Type-Options"] = "nosniff"
    return resp


def _origem_ok(request):
    host = request.META.get("HTTP_HOST", "")
    if not host or not RE_HOST.match(host):
        return False
    origem = request.META.get("HTTP_ORIGIN")
    if origem and origem not in ("http://" + host, "https://" + host):
        return False
    return True


def protegido(funcao):
    @functools.wraps(funcao)
    def interno(request, *args, **kwargs):
        if not _origem_ok(request):
            return _json({"erro": "Origem nao permitida."}, 403)
        return funcao(request, *args, **kwargs)
    return interno


def _ip_cliente(request):
    # O nginx grava X-Real-IP; o Django nao deve ficar exposto sem o nginx na frente.
    return (request.META.get("HTTP_X_REAL_IP") or request.META.get("REMOTE_ADDR") or "").strip()


def _eh_admin(request):
    return _ip_cliente(request) in settings.ADMIN_IPS


def _url_base_valida(url):
    if not url or not url.strip():
        return False
    if re.search(r"site[_-]?cliente", url):
        return False
    return re.match(r"^https?://[^\s/]+", url) is not None


def ler_config():
    cfg = {"GT_BASE_URL": "", "GT_API_KEY": "", "GT_EMPRESA_ID": "0", "GT_OFICINA_ID": ""}
    for nome, valor in os.environ.items():
        if nome.startswith("GT_") or nome.startswith("API_PBI_"):
            cfg[nome] = valor
    arquivo = settings.ENV_FILE
    if arquivo.exists():
        for linha in arquivo.read_text(encoding="utf-8-sig").splitlines():
            linha = linha.strip()
            if not linha or linha.startswith("#") or "=" not in linha:
                continue
            nome, valor = linha.split("=", 1)
            nome = nome.strip()
            valor = valor.strip().strip('"').strip("'")
            if nome:
                cfg[nome] = valor
    return cfg


def gravar_config(cfg):
    linhas = [
        "# Conexao com a API GlobalThings. Este arquivo nao deve ser compartilhado.",
        "GT_BASE_URL=%s" % cfg.get("GT_BASE_URL", ""),
        "GT_API_KEY=%s" % cfg.get("GT_API_KEY", ""),
        "GT_EMPRESA_ID=%s" % cfg.get("GT_EMPRESA_ID", "0"),
        "GT_OFICINA_ID=%s" % cfg.get("GT_OFICINA_ID", ""),
    ]
    for nome in sorted(n for n in cfg if n.startswith("API_PBI_")):
        linhas.append("%s=%s" % (nome, cfg[nome]))
    with _trava:
        # Escrita direta (nao troca o arquivo), para funcionar tambem com bind mount do Docker.
        with open(settings.ENV_FILE, "w", encoding="utf-8", newline="\n") as f:
            f.write("\n".join(linhas) + "\n")


def _corpo_json(request, limite=60000):
    if len(request.body) > limite:
        return None, _json({"erro": "Conteudo grande demais."}, 413)
    try:
        dados = json.loads(request.body.decode("utf-8") or "{}")
    except ValueError:
        return None, _json({"erro": "JSON invalido."}, 400)
    if not isinstance(dados, dict):
        return None, _json({"erro": "JSON invalido."}, 400)
    return dados, None


# ---------------------------------------------------------------------- proxy

@protegido
def proxy(request, resto):
    if request.method not in ("GET", "HEAD"):
        return _json({"erro": "Metodo nao permitido."}, 405)
    caminho = request.path[len("/proxy"):]
    if not RE_CAMINHO.match(caminho):
        return _json({"erro": "Caminho nao permitido."}, 400)

    cfg = ler_config()
    base = cfg.get("GT_BASE_URL", "")
    if not _url_base_valida(base):
        return _json({"erro": "URL do ambiente nao configurada. Informe na aba Parametros."}, 409)

    nome = request.META.get("HTTP_X_GT_TOKEN")
    if nome and not RE_TOKEN.match(nome):
        nome = None
    if not nome:
        nome = TOKEN_POR_ENDPOINT.get(caminho.rstrip("/").split("/")[-1])
    chave = cfg.get(nome, "") if nome else ""
    if not chave.strip():
        chave = cfg.get("GT_API_KEY", "")
    if not chave.strip():
        quem = nome or "este endpoint"
        return _json({"erro": "Token nao configurado para %s. Informe na aba Parametros." % quem}, 409)

    url = base.rstrip("/") + caminho
    consulta = request.META.get("QUERY_STRING", "")
    if consulta:
        url += "?" + consulta
    req = urllib.request.Request(url, method="GET", headers={"X-API-KEY": chave, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=240) as resp:
            corpo = resp.read()
        saida = HttpResponse(corpo, content_type="application/json; charset=utf-8")
        saida["Cache-Control"] = "no-store"
        return saida
    except urllib.error.HTTPError as e:
        status = e.code
        try:
            detalhe = e.read().decode("utf-8", "replace")
        except Exception:
            detalhe = str(e)
    except Exception as e:  # sem rede, tempo esgotado, DNS etc.
        status = 502
        detalhe = str(getattr(e, "reason", e))
    titulos = {
        401: "A API recusou a chave (401). Confira o token X-API-KEY.",
        403: "A chave nao tem acesso a este endpoint (403).",
        404: "Endpoint nao encontrado (404). Confira a URL base.",
    }
    titulo = titulos.get(status, "A API respondeu com falha (%d)." % status)
    return _json({"erro": titulo, "detalhe": detalhe[:600]}, status)


# --------------------------------------------------------------------- config

@protegido
def config(request):
    admin = _eh_admin(request)
    cfg = ler_config()
    if request.method == "GET":
        tokens = {n: bool(str(v).strip()) for n, v in cfg.items() if n.startswith("API_PBI_")}
        tem_os = tokens.get("API_PBI_REL_OS_ANALITICO", False) or bool(cfg.get("GT_API_KEY", "").strip())
        return _json({
            "configurado": _url_base_valida(cfg.get("GT_BASE_URL", "")) and tem_os,
            "baseUrl": cfg.get("GT_BASE_URL", "") if admin and _url_base_valida(cfg.get("GT_BASE_URL", "")) else "",
            "temChave": bool(cfg.get("GT_API_KEY", "").strip()),
            "tokens": tokens,
            "empresaId": cfg.get("GT_EMPRESA_ID", "0"),
            "oficinaId": cfg.get("GT_OFICINA_ID", ""),
            "remoto": not admin,
        })
    if request.method == "POST":
        if not admin:
            return _json({"erro": "Somente o administrador do painel pode alterar a conexao."}, 403)
        dados, erro = _corpo_json(request)
        if erro:
            return erro
        base = str(dados.get("baseUrl") or "").strip().rstrip("/")
        if base:
            base = re.sub(r"/api(/pbi(/v1)?)?$", "", base)
            if not _url_base_valida(base):
                return _json({"erro": "URL invalida. Use o formato https://servidor.exemplo.com.br"}, 400)
            cfg["GT_BASE_URL"] = base
        chave = str(dados.get("apiKey") or "").strip()
        if chave:
            cfg["GT_API_KEY"] = chave
        tokens = dados.get("tokens")
        if isinstance(tokens, dict):
            for nome, valor in tokens.items():
                valor = str(valor or "").strip()
                if RE_TOKEN.match(str(nome)) and valor and RE_VALOR_TOKEN.match(valor):
                    cfg[nome] = valor
        if str(dados.get("empresaId") or "").strip():
            cfg["GT_EMPRESA_ID"] = str(dados["empresaId"]).strip()
        if dados.get("oficinaId") is not None:
            cfg["GT_OFICINA_ID"] = str(dados["oficinaId"]).strip()
        gravar_config(cfg)
        return _json({"ok": True})
    return _json({"erro": "Metodo nao permitido."}, 405)


# ---------------------------------------------------------------------- prefs

@protegido
def prefs(request):
    arquivo = settings.DADOS_DIR / "preferencias.json"
    if request.method == "GET":
        texto = arquivo.read_text(encoding="utf-8") if arquivo.exists() else "{}"
        resp = HttpResponse(texto, content_type="application/json; charset=utf-8")
        resp["Cache-Control"] = "no-store"
        return resp
    if request.method == "POST":
        if not _eh_admin(request):
            return _json({"erro": "Somente o administrador do painel pode alterar estas configuracoes."}, 403)
        dados, erro = _corpo_json(request)
        if erro:
            return erro
        saida = {"regras": str(dados.get("regras") or ""), "despesas": []}
        despesas = dados.get("despesas")
        if isinstance(despesas, list):
            for d in despesas:
                if not isinstance(d, dict) or not d.get("unidade"):
                    continue
                try:
                    pct = float(str(d.get("percentual")).replace(",", "."))
                except ValueError:
                    continue
                saida["despesas"].append({"unidade": str(d["unidade"]), "percentual": pct})
        settings.DADOS_DIR.mkdir(parents=True, exist_ok=True)
        with _trava:
            arquivo.write_text(json.dumps(saida, ensure_ascii=False, indent=2), encoding="utf-8")
        return _json({"ok": True})
    return _json({"erro": "Metodo nao permitido."}, 405)
