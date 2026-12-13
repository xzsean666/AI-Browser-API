import { Global, Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { z } from "zod";
import { ApiAuthGuard } from "./common/api-auth.guard";
import { GlobalExceptionFilter } from "./common/http-exception.filter";
import { ChromesModule } from "./chromes/chromes.module";
import { EnginesModule } from "./engines/engines.module";
import { HealthController } from "./health/health.controller";
import { KvdbModule } from "./kvdb/kvdb.module";
import { ModelsModule } from "./models/models.module";
import { ProfilesModule } from "./profiles/profiles.module";
import { ProxiesModule } from "./proxies/proxies.module";
import { SchedulesModule } from "./schedules/schedules.controller";
import { TasksModule } from "./tasks/tasks.module";
import { TemplatesModule } from "./templates/templates.controller";
import { VerifierModule } from "./verifier/verifier.module";
import { VncModule } from "./vnc/vnc.module";

export const API_CONFIG = Symbol.for("API_CONFIG");

const PLACEHOLDER_SECRETS = new Set([
  "replace-with-strong-api-token",
  "replace-with-strong-internal-service-token",
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "change-me-postgres-password",
]);

const ApiEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    KVDB_DRIVER: z.enum(["sqlite", "postgresql"]).default("sqlite"),
    KVDB_URL: z.string().min(1).default("./data/kvdb/ai-browser.sqlite"),
    API_TOKENS: z.string().min(1, "API_TOKENS is required"),
    INTERNAL_SERVICE_TOKEN: z.string().min(8, "INTERNAL_SERVICE_TOKEN must be at least 8 characters"),
    APP_ENCRYPTION_KEY: z.string().min(16, "APP_ENCRYPTION_KEY is required"),
    TRUST_PROXY: z.enum(["true", "false"]).optional().default("false"),
    ALLOW_INSECURE_DEFAULTS: z.enum(["true", "false"]).optional().default("false"),
    BROWSER_MANAGER_URL: z.string().url().default("http://browser-manager:3002"),
    PLAYWRIGHT_WORKER_URL: z.string().url().default("http://playwright-worker:3003"),
    BROWSER_USE_WORKER_URL: z.string().url().default("http://browser-use-worker:8000"),
    ENGINES_CONFIG_PATH: z.string().min(1).default("./config/engines.yml"),
    TASK_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
    ARTIFACT_TTL_MS: z.coerce.number().int().min(60000).default(7 * 24 * 60 * 60 * 1000),
  })
  .superRefine((val, ctx) => {
    if (val.KVDB_DRIVER === "postgresql" && !val.KVDB_URL.startsWith("postgres")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["KVDB_URL"],
        message: "KVDB_URL must be a postgres:// or postgresql:// connection string when KVDB_DRIVER=postgresql",
      });
    }
    if (val.NODE_ENV === "production" && val.ALLOW_INSECURE_DEFAULTS !== "true") {
      const apiTokens = val.API_TOKENS.split(",").map((t) => t.trim());
      if (apiTokens.some((t) => PLACEHOLDER_SECRETS.has(t))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["API_TOKENS"],
          message: "API_TOKENS contains default placeholder secret in production mode",
        });
      }
      if (PLACEHOLDER_SECRETS.has(val.INTERNAL_SERVICE_TOKEN.trim())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["INTERNAL_SERVICE_TOKEN"],
          message: "INTERNAL_SERVICE_TOKEN cannot use default placeholder in production mode",
        });
      }
      if (PLACEHOLDER_SECRETS.has(val.APP_ENCRYPTION_KEY.trim())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["APP_ENCRYPTION_KEY"],
          message: "APP_ENCRYPTION_KEY cannot use default placeholder in production mode",
        });
      }
    }
  });

export type ApiConfig = z.infer<typeof ApiEnvSchema>;

export function validateApiEnv(env: Record<string, string | undefined>): ApiConfig {
  const parsed = ApiEnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid API environment configuration: ${details}`);
  }
  return parsed.data;
}

@Global()
@Module({
  providers: [
    {
      provide: API_CONFIG,
      useFactory: () => validateApiEnv(process.env),
    },
  ],
  exports: [API_CONFIG],
})
export class ApiConfigModule {}

@Module({
  imports: [
    ApiConfigModule,
    KvdbModule,
    ProfilesModule,
    ProxiesModule,
    ChromesModule,
    VncModule,
    ModelsModule,
    EnginesModule,
    VerifierModule,
    TasksModule,
    TemplatesModule,
    SchedulesModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ApiAuthGuard,
    },
  ],
  exports: [ApiConfigModule],
})
export class AppModule {}
