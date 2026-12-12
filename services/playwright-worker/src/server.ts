import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import {
  EngineExecuteRequestSchema,
  EngineHealthResponseSchema,
} from "@ai-browser/contracts";
import { CdpTaskRunner } from "./cdp-runner";

export interface PlaywrightWorkerServerOptions {
  internalToken?: string;
  maxConcurrency?: number;
  runner?: CdpTaskRunner;
}

function constantTimeEquals(a: string, b: string): boolean {
  const da = crypto.createHash("sha256").update(a, "utf8").digest();
  const db = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(da, db);
}

export function buildPlaywrightWorkerServer(
  options: PlaywrightWorkerServerOptions = {},
): FastifyInstance {
  const app = Fastify({ logger: false });
  const internalToken = (options.internalToken ?? process.env.INTERNAL_SERVICE_TOKEN ?? "").trim();
  const maxConcurrency = options.maxConcurrency ?? Number(process.env.PLAYWRIGHT_MAX_CONCURRENCY ?? 4);
  const runner = options.runner ?? new CdpTaskRunner();

  app.addHook("onRequest", async (req, reply) => {
    if (req.url === "/health" || req.url.startsWith("/health?")) {
      return;
    }
    const headerVal = req.headers["x-internal-token"];
    const token = typeof headerVal === "string" ? headerVal.trim() : "";
    if (!internalToken || !token || !constantTimeEquals(token, internalToken)) {
      return reply.status(401).send({
        error: {
          code: "PERMISSION_DENIED",
          message: "Missing or invalid X-Internal-Token",
        },
        statusCode: 401,
      });
    }
  });

  app.get("/health", async () => {
    return EngineHealthResponseSchema.parse({
      engineId: "playwright",
      version: "0.1.0",
      status: "ok",
      modes: ["actions"],
      activeTasks: runner.activeCount,
      maxConcurrency,
    });
  });

  app.post("/v1/execute", async (req, reply) => {
    const parsed = EngineExecuteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid execute payload",
        },
        statusCode: 400,
      });
    }
    const result = await runner.run(parsed.data);
    return reply.status(200).send(result);
  });

  app.get<{ Params: { taskId: string } }>("/v1/tasks/:taskId/progress", async (req) => {
    const progress = runner.getProgress(req.params.taskId);
    if (progress) {
      return progress;
    }
    return {
      taskId: req.params.taskId,
      running: false,
      step: 0,
      maxSteps: null,
      action: null,
      detail: null,
      logs: [],
      updatedAt: new Date().toISOString(),
    };
  });

  app.post<{ Params: { taskId: string } }>("/v1/tasks/:taskId/cancel", async (req) => {
    const cancelled = runner.cancel(req.params.taskId);
    return { taskId: req.params.taskId, cancelled };
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PLAYWRIGHT_WORKER_PORT ?? 3003);
  const app = buildPlaywrightWorkerServer();
  app.listen({ port, host: "0.0.0.0" }).catch((err) => {
    console.error("Failed to start playwright-worker:", err);
    process.exit(1);
  });
}
