import { describe, expect, it } from "vitest";
import { CryptoService, maskSecret, parseEncryptionKey } from "../src/common/crypto.service";

describe("CryptoService (AES-256-GCM)", () => {
  const hexKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("encrypts and decrypts secrets round-trip", () => {
    const crypto = new CryptoService(undefined, hexKey);
    const secret = "sk-live-secret-1234567890";
    const encrypted = crypto.encryptSecret(secret);

    expect(encrypted.ciphertext).not.toContain(secret);
    expect(crypto.decryptSecret(encrypted)).toBe(secret);
    expect(maskSecret(secret)).toBe("sk-l****7890");
    expect(maskSecret("abc")).toBe("****");
  });

  it("rejects tampered ciphertext or auth tag", () => {
    const crypto = new CryptoService(undefined, hexKey);
    const encrypted = crypto.encryptSecret("sk-sensitive-key");

    const tamperedTag = Buffer.from(encrypted.tag, "base64");
    tamperedTag[0] = (tamperedTag[0] ?? 0) ^ 0xff;
    expect(() =>
      crypto.decryptSecret({ ...encrypted, tag: tamperedTag.toString("base64") }),
    ).toThrow();

    const tamperedCipher = Buffer.from(encrypted.ciphertext, "base64");
    tamperedCipher[0] = (tamperedCipher[0] ?? 0) ^ 0xff;
    expect(() =>
      crypto.decryptSecret({ ...encrypted, ciphertext: tamperedCipher.toString("base64") }),
    ).toThrow();
  });

  it("rejects invalid encryption key sizes", () => {
    expect(() => parseEncryptionKey("too-short")).toThrow();
    expect(() => new CryptoService(undefined, "invalid-key")).toThrow();
  });
});
