from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from app.schemas import ArtifactType, ExecutionLogEntry, InlineArtifact


def encode_bytes_artifact(
    filename: str,
    raw: bytes,
    artifact_type: ArtifactType,
    mime_type: str,
) -> InlineArtifact:
    return InlineArtifact(
        type=artifact_type,
        mimeType=mime_type,
        filename=filename,
        contentBase64=base64.b64encode(raw).decode("ascii"),
    )


def encode_text_artifact(
    filename: str,
    content: str,
    artifact_type: ArtifactType = ArtifactType.LOG,
    mime_type: str = "text/plain; charset=utf-8",
) -> InlineArtifact:
    return encode_bytes_artifact(
        filename=filename,
        raw=content.encode("utf-8"),
        artifact_type=artifact_type,
        mime_type=mime_type,
    )


def cdp_ws_to_http_base(cdp_ws_url: str) -> str | None:
    """Convert ws://host:port/... into http://host:port for CDP HTTP endpoints (/json/list)."""
    parsed = urlsplit(cdp_ws_url)
    if parsed.scheme in ("http", "https"):
        return f"{parsed.scheme}://{parsed.netloc}"
    if parsed.scheme in ("ws", "wss"):
        http_scheme = "https" if parsed.scheme == "wss" else "http"
        return f"{http_scheme}://{parsed.netloc}"
    return None


def collect_agent_artifacts(
    *,
    task_id: str,
    screenshot_bytes: bytes | None = None,
    page_text_snippet: str | None = None,
    workspace: Path | None = None,
    execution_log: list[ExecutionLogEntry] | None = None,
) -> list[InlineArtifact]:
    """Collect stateless base64 inline artifacts for transmission back to services/api."""
    artifacts: list[InlineArtifact] = []

    if screenshot_bytes:
        is_jpeg = screenshot_bytes[:3] == b"\xff\xd8\xff"
        artifacts.append(
            encode_bytes_artifact(
                filename=f"{task_id}-final.{'jpg' if is_jpeg else 'png'}",
                raw=screenshot_bytes,
                artifact_type=ArtifactType.SCREENSHOT,
                mime_type="image/jpeg" if is_jpeg else "image/png",
            )
        )
    elif workspace and workspace.exists():
        raw_images = [
            *workspace.glob("*.png"),
            *workspace.glob("*.jpg"),
            *workspace.glob("*.jpeg"),
        ]
        downloads_dir = workspace / "downloads"
        if downloads_dir.exists():
            raw_images.extend(downloads_dir.glob("*.png"))
        image_files = sorted(
            raw_images,
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if image_files:
            latest = image_files[0]
            mime = "image/png" if latest.suffix.lower() == ".png" else "image/jpeg"
            try:
                artifacts.append(
                    encode_bytes_artifact(
                        filename=latest.name,
                        raw=latest.read_bytes(),
                        artifact_type=ArtifactType.SCREENSHOT,
                        mime_type=mime,
                    )
                )
            except OSError:
                pass

    if page_text_snippet:
        artifacts.append(
            encode_text_artifact(
                filename=f"{task_id}-snapshot.txt",
                content=page_text_snippet[:8000],
                artifact_type=ArtifactType.SNAPSHOT,
                mime_type="text/plain; charset=utf-8",
            )
        )

    if execution_log:
        serialized = json.dumps(
            [entry.model_dump() for entry in execution_log],
            ensure_ascii=False,
            indent=2,
        )
        artifacts.append(
            encode_text_artifact(
                filename=f"{task_id}-execution-log.json",
                content=serialized,
                artifact_type=ArtifactType.LOG,
                mime_type="application/json; charset=utf-8",
            )
        )

    return artifacts


def extract_last_message_screenshot(messages: list[Any] | None) -> bytes | None:
    """Inspect Browser-Use AgentHistoryList.messages for any BinaryContent PNG/JPEG screenshot."""
    if not messages:
        return None
    for msg in reversed(messages):
        parts = getattr(msg, "parts", None) or []
        for part in reversed(parts):
            content = getattr(part, "content", None)
            items = content if isinstance(content, list) else [content]
            for item in reversed(items):
                media_type = getattr(item, "media_type", "") or ""
                data = getattr(item, "data", None)
                if media_type.startswith("image/") and isinstance(data, (bytes, bytearray)):
                    return bytes(data)
    return None
