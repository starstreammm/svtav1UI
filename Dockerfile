# syntax=docker/dockerfile:1
# Map BuildKit's platform names to the native FFmpeg build directories.
FROM scratch AS media-amd64
COPY build/ffmpeg/amd/ /

FROM scratch AS media-arm64
COPY build/ffmpeg/arm/ /

FROM media-${TARGETARCH} AS media

FROM debian:trixie-slim AS worker-init
RUN apt-get update && apt-get install -y --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/*

# The native worker needs glibc and libgcc; FFmpeg is static.
FROM gcr.io/distroless/cc-debian13 AS worker
ARG TARGETARCH
ENV SVT_WORKER_DATA=/var/lib/svt-worker PATH="/usr/local/bin:/usr/bin:/bin"
WORKDIR /var/lib/svt-worker
COPY --from=worker-init /usr/bin/tini /usr/bin/tini
COPY --from=media /ffmpeg /usr/local/bin/ffmpeg
COPY --chmod=755 build/worker/${TARGETARCH}/svt-worker /usr/local/bin/svt-worker
VOLUME ["/var/lib/svt-worker"]
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "svt-worker"]
CMD ["run"]

FROM python:3.14.10-slim-trixie AS python-base
WORKDIR /app

FROM python-base AS manager-deps
COPY pyproject.toml uv.lock ./
# ETA training and prediction use CatBoost without plots or graph rendering.
RUN pip install --no-cache-dir uv \
    && uv export --locked --no-dev --group docker --no-emit-project \
        --prune graphviz --prune matplotlib --prune plotly > requirements.txt \
    && uv venv \
    && uv pip sync --no-cache --require-hashes requirements.txt

FROM python-base AS manager
# CatBoost publishes glibc wheels for amd64 and arm64.
RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx libnginx-mod-stream tini libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=manager-deps --exclude=**/tests /app/.venv /app/.venv
COPY --from=media /ffprobe /usr/local/bin/ffprobe
ENV PATH="/app/.venv/bin:$PATH" SVT_BEHIND_NGINX=1
COPY manager/*.py ./manager/
COPY manager/sql/*.sql ./manager/sql/
RUN mkdir -m 700 /app/manager/data
COPY build/client/ /usr/share/nginx/html/
COPY docker/nginx.conf /etc/nginx/nginx.conf
COPY docker/supervisord.conf /etc/supervisord.conf
COPY docker/manager.ini /etc/supervisor.d/
EXPOSE 38889/tcp 33300/tcp 33301/tcp
VOLUME ["/app/manager/data"]
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--", "/app/.venv/bin/supervisord", "-c", "/etc/supervisord.conf"]

FROM manager AS aio
ENV SVT_WORKER_DATA=/var/lib/svt-worker
RUN apt-get update && apt-get install -y --no-install-recommends curl jq \
    && rm -rf /var/lib/apt/lists/* && mkdir -p "$SVT_WORKER_DATA"
COPY --from=worker /usr/local/bin/svt-worker /usr/local/bin/ffmpeg /usr/local/bin/
COPY docker/aio.ini /etc/supervisor.d/
COPY --chmod=755 docker/aio-worker.sh /usr/local/bin/aio-worker
VOLUME ["/var/lib/svt-worker"]
