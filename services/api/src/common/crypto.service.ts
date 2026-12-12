import crypto from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import type { ApiConfig } from "../app.module";

export const CRYPTO_MASTER_KEY = Symbol.for("CRYPTO_MASTER_KEY");

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  tag: string;
}

export function parseEncryptionKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  const base64Candidate = trimmed.startsWith("base64:") ? trimmed.slice("base64:".length) : trimmed;
  if (/^[A-Za-z0-9+/=]{43,44}$/.test(base64Candidate)) {
    const decoded = Buffer.from(base64Candidate, "base64");
    if (decoded.length === 32) {
      return decoded;
    }
  }

  const utf8 = Buffer.from(trimmed, "utf8");
  if (utf8.length === 32) {
    return utf8;
  }

  throw new Error(
    "APP_ENCRYPTION_KEY must represent 32 bytes (64 hex chars, 32-byte base64, or 32-byte UTF-8 string)",
  );
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) {
    return "****";
  }
  if (trimmed.length <= 8) {
    return `****${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

@Injectable()
export class CryptoService {
  private readonly key: Buffer;

  constructor(
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(CRYPTO_MASTER_KEY) explicitKey?: string,
  ) {
    const raw = explicitKey ?? apiConfig?.APP_ENCRYPTION_KEY ?? process.env.APP_ENCRYPTION_KEY;
    if (!raw) {
      throw new Error("APP_ENCRYPTION_KEY is required for CryptoService");
    }
    this.key = parseEncryptionKey(raw);
  }

  encryptSecret(plaintext: string): EncryptedPayload {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      ciphertext: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
    };
  }

  decryptSecret(payload: EncryptedPayload): string {
    const iv = Buffer.from(payload.iv, "base64");
    const tag = Buffer.from(payload.tag, "base64");
    const ciphertext = Buffer.from(payload.ciphertext, "base64");

    if (iv.length !== 12 || tag.length !== 16) {
      throw new Error("Invalid encrypted payload format");
    }

    const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
  }

  maskSecret(secret: string): string {
    return maskSecret(secret);
  }

  /** Non-reversible keyed HMAC prefix identifying identical API keys across model groups. */
  fingerprintSecret(secret: string): string {
    return crypto.createHmac("sha256", this.key).update(secret.trim()).digest("hex").slice(0, 12);
  }
}
