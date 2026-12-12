import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { validateApiEnv } from "../src/app.module";
import { HealthController } from "../src/health/health.controller";

describe("HealthController & Env Validation", () => {
  it("returns ok status, service name, version, and ISO timestamp", async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
    }).compile();

    const controller = moduleRef.get(HealthController);
    const result = await controller.getHealth();

    expect(result.status).toBe("ok");
    expect(result.service).toBe("ai-browser-api");
    expect(typeof result.version).toBe("string");
    expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
    expect(controller.verifyAuth().valid).toBe(true);

    const metricsText = await controller.getMetrics();
    expect(metricsText).toContain("ai_browser_up 1");
  });

  it("throws explicit error when required environment variables are missing", () => {
    expect(() => validateApiEnv({})).toThrowError(/API_TOKENS/);
    expect(() =>
      validateApiEnv({
        API_TOKENS: "tok-1",
        INTERNAL_SERVICE_TOKEN: "short",
        APP_ENCRYPTION_KEY: "key",
      }),
    ).toThrowError(/INTERNAL_SERVICE_TOKEN/);
  });

  it("accepts valid sqlite and postgresql environment configs", () => {
    const sqliteCfg = validateApiEnv({
      KVDB_DRIVER: "sqlite",
      KVDB_URL: ":memory:",
      API_TOKENS: "tok-1",
      INTERNAL_SERVICE_TOKEN: "internal-secret-1234",
      APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
    });
    expect(sqliteCfg.API_PORT).toBe(3001);
    expect(sqliteCfg.KVDB_DRIVER).toBe("sqlite");

    expect(() =>
      validateApiEnv({
        KVDB_DRIVER: "postgresql",
        KVDB_URL: "./local.sqlite",
        API_TOKENS: "tok-1",
        INTERNAL_SERVICE_TOKEN: "internal-secret-1234",
        APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
      }),
    ).toThrowError(/KVDB_URL/);

    // Production mode must reject placeholder secrets
    expect(() =>
      validateApiEnv({
        NODE_ENV: "production",
        API_TOKENS: "replace-with-strong-api-token",
        INTERNAL_SERVICE_TOKEN: "internal-secret-1234",
        APP_ENCRYPTION_KEY: "real-production-encryption-key-32b",
      }),
    ).toThrowError(/placeholder/);
  });
});
