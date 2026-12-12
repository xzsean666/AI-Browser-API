import crypto from "node:crypto";

export const SESSION_COOKIE_NAME = "ai_browser_session";
export const SESSION_TTL_SECONDS = 24 * 60 * 60;

interface SessionPayload {
  token: string;
  iat: number;
  exp: number;
}

export function getSessionKey(explicitSecret?: string): Buffer {
  const secret = explicitSecret ?? process.env.WEB_SESSION_SECRET ?? "";
  if (secret.trim().length < 16) {
    throw new Error("WEB_SESSION_SECRET must be configured with at least 16 characters");
  }
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

export function sealSessionToken(token: string, explicitSecret?: string): string {
  const key = getSessionKey(explicitSecret);
  const iv = crypto.randomBytes(12);
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    token,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function unsealSessionToken(cookieValue: string | undefined, explicitSecret?: string): string | null {
  if (!cookieValue) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 3) return null;

  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return null;

  try {
    const key = getSessionKey(explicitSecret);
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const data = Buffer.from(dataB64, "base64url");
    if (iv.length !== 12 || tag.length !== 16) return null;

    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(plaintext) as Partial<SessionPayload>;
    if (
      typeof parsed.token !== "string" ||
      parsed.token.length === 0 ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed.token;
  } catch {
    return null;
  }
}

export function validateProxyPathSegments(segments: string[]): string | null {
  if (!Array.isArray(segments) || segments.length === 0) {
    return null;
  }

  const isChromeDownloadFile =
    segments.length === 4 && segments[0] === "chromes" && segments[2] === "downloads";

  const normalized: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const rawSeg = segments[i]!;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }

    if (
      !decoded ||
      decoded === "." ||
      decoded === ".." ||
      decoded.startsWith(".") ||
      decoded.includes("..") ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0") ||
      decoded.includes("://") ||
      decoded.includes("@") ||
      decoded.includes("?") ||
      decoded.includes("#")
    ) {
      return null;
    }

    const isDownloadFilenameSeg = isChromeDownloadFile && i === 3;
    const allowedPattern = isDownloadFilenameSeg
      ? /^[\p{L}\p{N} ._:+(),[\]-]{1,255}$/u
      : /^[a-zA-Z0-9._:-]+$/;

    if (!allowedPattern.test(decoded)) {
      return null;
    }
    normalized.push(encodeURIComponent(decoded));
  }

  const joined = normalized.join("/");
  if (joined.toLowerCase().startsWith("http:") || joined.toLowerCase().startsWith("https:")) {
    return null;
  }
  return joined;
}

export function getApiInternalUrl(): string {
  return (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
}
