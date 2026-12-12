FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    SCREEN_WIDTH=1440 \
    SCREEN_HEIGHT=900 \
    SCREEN_DEPTH=24 \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    xvfb \
    openbox \
    x11vnc \
    novnc \
    websockify \
    supervisor \
    curl \
    procps \
    ca-certificates \
    dbus-x11 \
    fonts-noto-cjk \
    fonts-liberation \
    libnss3 \
    libgbm1 \
    python3 \
    && rm -rf /var/lib/apt/lists/*

# Create non-root user and persistent data directories
RUN groupadd -g 1000 chrome \
    && useradd -m -u 1000 -g 1000 -s /bin/bash chrome \
    && mkdir -p /data/profile /data/downloads /var/log/supervisor /var/run/supervisor \
    && chown -R chrome:chrome /data /var/log/supervisor /var/run/supervisor

# Lightweight internal CDP HTTP Host-header & WebSocket relay (listens on 0.0.0.0:9222 -> 127.0.0.1:9223)
# Rewrites incoming Host header so Chromium accepts Docker service names (e.g. ai-browser-chrome-xxx:9222)
# and rewrites /json/* webSocketDebuggerUrl host back to the caller Host header.
RUN mkdir -p /etc/chromium/policies/managed \
    && cat <<'JSON' > /etc/chromium/policies/managed/ai-browser.json
{
  "DownloadDirectory": "/data/downloads",
  "PromptForDownloadLocation": false
}
JSON

RUN cat <<'PY' > /usr/local/bin/cdp-proxy.py
#!/usr/bin/env python3
import asyncio
import os
import re

LISTEN_HOST = "0.0.0.0"
LISTEN_PORT = int(os.environ.get("CDP_PUBLIC_PORT", "9222"))
TARGET_HOST = "127.0.0.1"
TARGET_PORT = int(os.environ.get("CDP_INTERNAL_PORT", "9223"))

async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass

async def handle_client(client_reader: asyncio.StreamReader, client_writer: asyncio.StreamWriter) -> None:
    upstream_writer = None
    try:
        upstream_reader, upstream_writer = await asyncio.open_connection(TARGET_HOST, TARGET_PORT)
        header_bytes = await client_reader.readuntil(b"\r\n\r\n")
        header_text = header_bytes.decode("latin1")
        lines = header_text.split("\r\n")
        orig_host = f"127.0.0.1:{LISTEN_PORT}"
        is_upgrade = any(
            line.lower().startswith("upgrade:") and "websocket" in line.lower()
            for line in lines[1:]
        )
        new_lines = []
        for idx, line in enumerate(lines):
            if idx > 0 and line.lower().startswith("host:"):
                orig_host = line.split(":", 1)[1].strip()
                new_lines.append(f"Host: 127.0.0.1:{TARGET_PORT}")
            elif idx > 0 and line.lower().startswith("connection:") and not is_upgrade:
                # Force single-request HTTP close for /json/* polling so pooled clients do not reuse a closed socket
                continue
            else:
                new_lines.append(line)

        if not is_upgrade:
            insert_at = max(1, len(new_lines) - 2)
            new_lines.insert(insert_at, "Connection: close")

        rewritten = "\r\n".join(new_lines).encode("latin1")
        upstream_writer.write(rewritten)
        await upstream_writer.drain()

        if is_upgrade:
            await asyncio.gather(
                pipe(client_reader, upstream_writer),
                pipe(upstream_reader, client_writer),
                return_exceptions=True,
            )
            return

        # For plain HTTP (/json/version, /json/list, /json/new, /json/close/...),
        # read response headers and rewrite localhost/127.0.0.1:TARGET_PORT in JSON body.
        resp_head = await upstream_reader.readuntil(b"\r\n\r\n")
        resp_head_text = resp_head.decode("latin1")
        content_length = None
        is_chunked = False
        resp_lines = resp_head_text.split("\r\n")
        for line in resp_lines[1:]:
            low = line.lower()
            if low.startswith("content-length:"):
                content_length = int(line.split(":", 1)[1].strip())
            elif low.startswith("transfer-encoding:") and "chunked" in low:
                is_chunked = True

        body = b""
        if content_length is not None:
            if content_length > 0:
                body = await upstream_reader.readexactly(content_length)
        elif not is_chunked:
            body = await upstream_reader.read()

        if body:
            body_text = body.decode("utf-8", errors="replace")
            body_text = re.sub(
                rf"(ws|http)://(127\.0\.0\.1|localhost):{TARGET_PORT}",
                rf"\1://{orig_host}",
                body_text,
            )
            body = body_text.encode("utf-8")
            updated_lines = []
            for line in resp_lines:
                low_line = line.lower()
                if low_line.startswith("content-length:"):
                    updated_lines.append(f"Content-Length: {len(body)}")
                elif low_line.startswith("connection:"):
                    continue
                else:
                    updated_lines.append(line)
            insert_at = max(1, len(updated_lines) - 2)
            updated_lines.insert(insert_at, "Connection: close")
            resp_head = "\r\n".join(updated_lines).encode("latin1")

        client_writer.write(resp_head + body)
        await client_writer.drain()
        if is_chunked:
            await pipe(upstream_reader, client_writer)
    except Exception:
        pass
    finally:
        for w in (client_writer, upstream_writer):
            if w is not None:
                try:
                    w.close()
                except Exception:
                    pass

async def main() -> None:
    server = await asyncio.start_server(handle_client, LISTEN_HOST, LISTEN_PORT)
    async with server:
        await server.serve_forever()

if __name__ == "__main__":
    asyncio.run(main())
PY
RUN chmod +x /usr/local/bin/cdp-proxy.py

# Remove Minimize (I) button from Openbox titlebar so operators cannot accidentally hide Chromium
RUN if [ -f /etc/xdg/openbox/rc.xml ]; then \
      sed -i 's|<titleLayout>NLIMC</titleLayout>|<titleLayout>NLMC</titleLayout>|' /etc/xdg/openbox/rc.xml; \
    fi

COPY supervisord.conf /etc/supervisor/conf.d/chrome-base.conf
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
COPY healthcheck.sh /usr/local/bin/healthcheck.sh
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/healthcheck.sh

EXPOSE 9222 6080

HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
  CMD /usr/local/bin/healthcheck.sh

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
