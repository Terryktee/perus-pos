#!/bin/sh
# Makes infra/.env with fresh secrets. Usage: new-env.sh app.example.com api.example.com
set -eu
cd "$(dirname "$0")/.."
[ $# -eq 2 ] || { echo "Usage: $0 <domain of the app> <domain of the API>" >&2; exit 2; }
[ ! -e .env ] || { echo "infra/.env exists already. Its keys are needed to read stored data, so it is left alone." >&2; exit 1; }
key() { head -c "$1" /dev/urandom | base64 | tr -d '\n' | tr '+/' '-_'; }
umask 077
sed -e "s|^APP_DOMAIN=.*|APP_DOMAIN=$1|" -e "s|^API_DOMAIN=.*|API_DOMAIN=$2|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(key 30)|" \
    -e "s|^DJANGO_SECRET_KEY=.*|DJANGO_SECRET_KEY=$(key 48)|" \
    -e "s|^FIELD_ENCRYPTION_KEYS=.*|FIELD_ENCRYPTION_KEYS=$(key 32)|" .env.example > .env
echo "infra/.env is made. Fill in the mail settings, and keep a copy of the file somewhere safe."
