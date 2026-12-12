import "reflect-metadata";
import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { KvdbRateLimitError } from "kvdb-sdk";
import { describe, expect, it } from "vitest";
import { ApiAuthGuard, IS_PUBLIC_KEY } from "../src/common/api-auth.guard";
import { AppHttpException } from "../src/common/http-exception.filter";
import { KvdbService } from "../src/kvdb/kvdb.service";

function makeContext(headers: Record<string, string>, isPublic = false): ExecutionContext {
  const handler = () => {};
  class DummyController {}
  if (isPublic) {
    Reflect.defineMetadata(IS_PUBLIC_KEY, true, handler);
  }
  return {
    getHandler: () => handler,
    getClass: () => DummyController,
    switchToHttp: () => ({
      getRequest: () => ({
        headers,
        ip: "127.0.0.1",
        socket: { remoteAddress: "127.0.0.1" },
      }),
    }),
  } as unknown as ExecutionContext;
}

describe("ApiAuthGuard", () => {
  it("allows @Public() routes without Bearer token", async () => {
    const guard = new ApiAuthGuard(new Reflector(), {
      NODE_ENV: "test",
      API_PORT: 3001,
      KVDB_DRIVER: "sqlite",
      KVDB_URL: ":memory:",
      API_TOKENS: "secret-token-1,secret-token-2",
      INTERNAL_SERVICE_TOKEN: "internal-1234",
      APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
      TRUST_PROXY: "false",
      ALLOW_INSECURE_DEFAULTS: "false",
      BROWSER_MANAGER_URL: "http://browser-manager:3002",
      PLAYWRIGHT_WORKER_URL: "http://playwright-worker:3003",
      BROWSER_USE_WORKER_URL: "http://browser-use-worker:8000",
      ENGINES_CONFIG_PATH: "./config/engines.yml",
      TASK_WORKER_CONCURRENCY: 4,
      ARTIFACT_TTL_MS: 60000,
    });

    await expect(guard.canActivate(makeContext({}, true))).resolves.toBe(true);
  });

  it("rejects missing or invalid tokens with 401 and accepts valid tokens", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const guard = new ApiAuthGuard(
        new Reflector(),
        {
          NODE_ENV: "test",
          API_PORT: 3001,
          KVDB_DRIVER: "sqlite",
          KVDB_URL: ":memory:",
          API_TOKENS: "valid-token-alpha,valid-token-beta",
          INTERNAL_SERVICE_TOKEN: "internal-1234",
          APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
          TRUST_PROXY: "false",
          ALLOW_INSECURE_DEFAULTS: "false",
          BROWSER_MANAGER_URL: "http://browser-manager:3002",
          PLAYWRIGHT_WORKER_URL: "http://playwright-worker:3003",
          BROWSER_USE_WORKER_URL: "http://browser-use-worker:8000",
          ENGINES_CONFIG_PATH: "./config/engines.yml",
          TASK_WORKER_CONCURRENCY: 4,
          ARTIFACT_TTL_MS: 60000,
        },
        kvdb,
      );

      await expect(guard.canActivate(makeContext({}))).rejects.toThrowError(AppHttpException);
      await expect(
        guard.canActivate(makeContext({ authorization: "Bearer wrong-token" })),
      ).rejects.toThrowError(AppHttpException);

      await expect(
        guard.canActivate(makeContext({ authorization: "Bearer valid-token-beta" })),
      ).resolves.toBe(true);
    } finally {
      await kvdb.onModuleDestroy();
    }
  });

  it("rejects all protected requests when API_TOKENS is empty and enforces kvdb rate limiting", async () => {
    const prevRateLimit = process.env.API_RATE_LIMIT_PER_MIN;
    process.env.API_RATE_LIMIT_PER_MIN = "2";
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const guard = new ApiAuthGuard(
        new Reflector(),
        {
          NODE_ENV: "test",
          API_PORT: 3001,
          KVDB_DRIVER: "sqlite",
          KVDB_URL: ":memory:",
          API_TOKENS: "",
          INTERNAL_SERVICE_TOKEN: "internal-1234",
          APP_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef",
          TRUST_PROXY: "false",
          ALLOW_INSECURE_DEFAULTS: "false",
          BROWSER_MANAGER_URL: "http://browser-manager:3002",
          PLAYWRIGHT_WORKER_URL: "http://playwright-worker:3003",
          BROWSER_USE_WORKER_URL: "http://browser-use-worker:8000",
          ENGINES_CONFIG_PATH: "./config/engines.yml",
          TASK_WORKER_CONCURRENCY: 4,
          ARTIFACT_TTL_MS: 60000,
        },
        kvdb,
      );

      await expect(
        guard.canActivate(makeContext({ authorization: "Bearer anything" })),
      ).rejects.toThrowError(AppHttpException);

      await expect(
        guard.canActivate(makeContext({ authorization: "Bearer anything" })),
      ).rejects.toThrowError(AppHttpException);

      await expect(
        guard.canActivate(makeContext({ authorization: "Bearer anything" })),
      ).rejects.toThrowError(KvdbRateLimitError);

      // Spoofing x-forwarded-for when TRUST_PROXY=false must still hit the same socket IP limit
      await expect(
        guard.canActivate(
          makeContext({ authorization: "Bearer anything", "x-forwarded-for": "203.0.113.99" }),
        ),
      ).rejects.toThrowError(KvdbRateLimitError);
    } finally {
      if (prevRateLimit === undefined) {
        delete process.env.API_RATE_LIMIT_PER_MIN;
      } else {
        process.env.API_RATE_LIMIT_PER_MIN = prevRateLimit;
      }
      await kvdb.onModuleDestroy();
    }
  });
});
