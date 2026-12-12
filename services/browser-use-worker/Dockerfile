FROM python:3.12-slim

ARG PIP_INDEX_URL

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    HOME=/home/worker \
    BH_RUNTIME_DIR=/tmp/bh-worker \
    BH_TMP_DIR=/tmp/bh-worker

WORKDIR /app

RUN groupadd -g 1000 worker \
    && useradd -m -u 1000 -g 1000 -s /bin/bash worker \
    && mkdir -p /home/worker /tmp/bh-worker \
    && chown -R worker:worker /home/worker /tmp/bh-worker \
    && chmod 700 /tmp/bh-worker

COPY services/browser-use-worker/pyproject.toml ./pyproject.toml

# Install runtime dependencies without downloading local browser binaries (attaches to chrome-base via CDP)
RUN mkdir -p app \
    && pip install --no-cache-dir --prefer-binary ${PIP_INDEX_URL:+-i "$PIP_INDEX_URL"} .

COPY services/browser-use-worker/app ./app

RUN chown -R worker:worker /app

USER worker

EXPOSE 8000

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
