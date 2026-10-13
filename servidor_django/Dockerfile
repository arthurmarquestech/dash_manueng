FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY manage.py .
COPY painel ./painel
EXPOSE 8000
# 3 processos x 4 threads: varias consultas pesadas ao mesmo tempo, sem fila.
CMD ["gunicorn", "painel.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3", "--threads", "4", "--timeout", "300"]
