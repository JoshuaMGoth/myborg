# Multi-stage build: Node builds the SPA, Python runs the app.
FROM node:22-alpine AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install
COPY frontend/ ./
RUN npm run build -- --outDir /out --emptyOutDir

FROM python:3.12-slim
LABEL org.opencontainers.image.title="My Borg" \
      org.opencontainers.image.description="A clean, central web dashboard for BorgBackup" \
      org.opencontainers.image.source="https://github.com/JoshuaMGoth/myborg" \
      org.opencontainers.image.licenses="MIT"

WORKDIR /app
COPY backend/pyproject.toml ./
COPY backend/myborg ./myborg
RUN pip install --no-cache-dir .
COPY --from=frontend /out /app/static

ENV MYBORG_DATA_DIR=/data \
    MYBORG_STATIC_DIR=/app/static \
    MYBORG_PORT=8420

VOLUME /data
EXPOSE 8420

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://localhost:8420/api/health')" || exit 1

CMD ["python", "-m", "uvicorn", "myborg.main:app", "--host", "0.0.0.0", "--port", "8420"]
