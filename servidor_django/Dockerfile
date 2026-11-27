# Render: Root Directory / Docker context = servidor_django
FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY manage.py .
COPY painel ./painel
COPY public ./public

ENV PANEL_PUBLIC=/srv/public
EXPOSE 8000
CMD ["sh", "-c", "gunicorn painel.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers 2 --threads 4 --timeout 300"]
