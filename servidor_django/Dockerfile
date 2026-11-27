# Build no Render com Docker Build Context = raiz do repositorio (.)
# Dockerfile Path = servidor_django/Dockerfile
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv

COPY servidor_django/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY servidor_django/manage.py .
COPY servidor_django/painel ./painel
COPY app/public ./public

ENV PANEL_PUBLIC=/srv/public
EXPOSE 8000
# Render injeta a porta em $PORT
CMD ["sh", "-c", "gunicorn painel.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers 2 --threads 4 --timeout 300"]
