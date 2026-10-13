# Painel de Manutencao - Django + nginx

O Django substitui o `app/servidor.ps1` com as mesmas rotas (`/proxy/...`, `/local/config`,
`/local/prefs`). O nginx entrega os arquivos de `app/public` e encaminha essas rotas ao Django.
O painel (HTML/JS/CSS) nao muda.

Os tokens ficam so no servidor (arquivo `.env` na raiz do projeto, no mesmo formato de hoje).
Quem acessa de um IP que nao esta em `ADMIN_IPS` ve o painel em leitura: nao ve a URL da API
e nao altera conexao nem unidades/despesas.

> Este pacote ainda nao foi executado: o notebook de desenvolvimento nao tem Python.
> Teste primeiro com `curl http://SERVIDOR/local/config` (deve devolver JSON com `"remoto"`).

## Opcao A - Docker (Linux ou Windows com Docker)

1. Copie o projeto inteiro para o servidor (inclua o `.env` com URL e tokens).
2. Edite `docker-compose.yml`: `ADMIN_IPS` (seu IP) e `DJANGO_SECRET_KEY`.
3. `cd servidor_django && docker compose up -d --build`
4. Abra `http://IP-DO-SERVIDOR`.

Obs.: no Docker Desktop do Windows o IP visto pelo nginx pode ser o do gateway do Docker;
prefira Linux, ou veja o IP exibido no log do nginx (`docker compose logs nginx`).

## Opcao B - Linux sem Docker

```bash
sudo mkdir -p /opt/painel && sudo cp -r . /opt/painel      # projeto inteiro, com .env
cd /opt/painel && python3 -m venv venv && venv/bin/pip install -r servidor_django/requirements.txt
sudo cp servidor_django/deploy/painel.service /etc/systemd/system/   # ajuste ADMIN_IPS e a chave
sudo cp servidor_django/deploy/nginx-linux.conf /etc/nginx/conf.d/painel.conf
sudo systemctl daemon-reload && sudo systemctl enable --now painel && sudo systemctl reload nginx
```
Crie o usuario `painel` (ou troque `User=` no service) com permissao de escrita em `/opt/painel/.env` e `/opt/painel/dados`.

## Opcao D - Windows portatil (sem instalar nada, sem administrador)

Ja testada neste notebook. Python e nginx ficam em `servidor_django\runtime` (nao vai para o git).
Execute `servidor_django\iniciar-portatil.bat` e abra `http://127.0.0.1:8080`.
Porta e administradores: `set PORTA=8080` e `set ADMIN_IPS=127.0.0.1,::1` antes de executar.
Para outras pessoas acessarem, o firewall do Windows precisa liberar a porta de entrada (TI).

## Opcao C - Windows

1. Instale Python 3.12 e baixe o nginx para Windows (nginx.org).
2. Copie o projeto para `C:\painel` (com `.env`).
3. Substitua o `conf\nginx.conf` do nginx por `deploy\nginx-windows.conf` e inicie o `nginx.exe`.
4. Execute `servidor_django\iniciar-django-windows.bat` (defina antes `set ADMIN_IPS=seu.ip`).
5. Libere a porta 80 de entrada no firewall (precisa de administrador).

## Senha de acesso (opcional)

No arquivo de configuracao do nginx, descomente `auth_basic` e gere o arquivo de senhas:
`htpasswd -c /etc/nginx/.htpasswd usuario` (Linux). Para HTTPS, use um certificado da empresa.

## Seguranca

- O Django escuta so em `127.0.0.1` / rede interna do Docker; nao o exponha sem o nginx (o IP do cliente vem do nginx).
- Nao publique o servidor na internet: ele da acesso de leitura aos dados de OS de toda a empresa.
