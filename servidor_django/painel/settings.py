"""Configuracao minima: o Django aqui so repassa consultas a API e guarda preferencias.
Nao ha banco de dados. Login simples via PANEL_USER / PANEL_PASSWORD."""
import os
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent      # .../servidor_django
RAIZ = BASE.parent                                  # raiz do projeto (onde fica o .env)

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "troque-esta-chave-no-servidor")
DEBUG = os.environ.get("DJANGO_DEBUG", "0") == "1"
ALLOWED_HOSTS = ["*"]

INSTALLED_APPS = []
MIDDLEWARE = [
    "painel.auth.AuthMiddleware",
]
ROOT_URLCONF = "painel.urls"
WSGI_APPLICATION = "painel.wsgi.application"
DATABASES = {}
USE_TZ = True

# Arquivo com a URL base e os tokens da API (nunca vai para o navegador).
ENV_FILE = Path(os.environ.get("ENV_FILE", str(RAIZ / ".env")))
# Pasta das preferencias compartilhadas (unidades e % de despesa).
DADOS_DIR = Path(os.environ.get("DADOS_DIR", str(RAIZ / "dados")))
# IPs que podem alterar conexao/preferencias (quem nao esta na lista ve o painel em leitura).
ADMIN_IPS = [i.strip() for i in os.environ.get("ADMIN_IPS", "127.0.0.1,::1").split(",") if i.strip()]

# Login publico (Render). Se vazio, o painel fica aberto (modo rede local).
PANEL_USER = os.environ.get("PANEL_USER", "")
PANEL_PASSWORD = os.environ.get("PANEL_PASSWORD", "")
# Opcional: caminho absoluto da pasta com index.html (app/public).
PANEL_PUBLIC = os.environ.get("PANEL_PUBLIC", "")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "WARNING"},
}
