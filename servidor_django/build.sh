#!/usr/bin/env bash
set -euo pipefail
pip install -r requirements.txt
# Com Root Directory = servidor_django, a UI fica em ../app/public
rm -rf public
if [ -f ../app/public/index.html ]; then
  cp -a ../app/public public
  echo "UI copiada de ../app/public"
elif [ -f app/public/index.html ]; then
  cp -a app/public public
  echo "UI copiada de app/public"
else
  echo "ERRO: nao achei app/public/index.html" >&2
  ls -la .. || true
  ls -la ../app || true
  exit 1
fi
