# Django API and background worker. Build from the repository root:
#   docker build -f backend/Dockerfile -t perus-api .
FROM python:3.13-slim-bookworm AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 UV_LINK_MODE=copy UV_PROJECT_ENVIRONMENT=/opt/venv PATH=/opt/venv/bin:$PATH
RUN pip install --no-cache-dir uv==0.14.0
WORKDIR /app
COPY backend/pyproject.toml backend/uv.lock ./

FROM base AS dev
RUN uv sync --locked
COPY backend ./
CMD ["python", "manage.py", "runserver", "0.0.0.0:8000"]

FROM base AS build
RUN uv sync --locked --no-dev --compile-bytecode

FROM python:3.13-slim-bookworm AS production
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PATH=/opt/venv/bin:$PATH MEDIA_ROOT=/data/media PRIVATE_MEDIA_ROOT=/data/private
# New volumes take over the owner of these folders, so the unprivileged user can write to them.
RUN useradd --uid 10001 --no-create-home perus && mkdir -p /data/media /data/private && chown -R perus /data
COPY --from=build /opt/venv /opt/venv
WORKDIR /app
COPY backend ./
USER perus
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s CMD ["python", "scripts/healthcheck.py", "api"]
# Threads, because most time is spent waiting for the database or a payment provider.
CMD ["sh", "-c", "exec gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers ${WEB_CONCURRENCY:-3} --threads ${WEB_THREADS:-4} --timeout 60 --graceful-timeout 30 --max-requests 5000 --max-requests-jitter 500 --worker-tmp-dir /dev/shm --no-control-socket --access-logfile -"]
