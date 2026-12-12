import crypto from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { CdpClient } from "./cdp-client";
import { ChromeLifecycleManager } from "./chrome-lifecycle";
import { ManagedDockerClient, ManagerError } from "./docker-client";
import { ProfileVolumeManager } from "./profile-volumes";
import { registerChromeRoutes } from "./routes/chromes";

export interface BrowserManagerServerDeps {
  internalToken?: string;
  dockerClient?: ManagedDockerClient;
  cdpClient?: CdpClient;
  dataDir?: string;
  hostDataDir?: string;
  chromeProxy?: string;
  chromeProxyBypass?: string;
}

function constantTimeEquals(a: string, b: string): boolean {
  const da = crypto.createHash("sha256").update(a, "utf8").digest();
  const db = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(da, db);
}

export function buildBrowserManagerServer(deps: BrowserManagerServerDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false });
  const internalToken = (deps.internalToken ?? process.env.INTERNAL_SERVICE_TOKEN ?? "").trim();
  const dockerClient = deps.dockerClient ?? new ManagedDockerClient();
  const profileVolumes = new ProfileVolumeManager(dockerClient, {
    dataDir: deps.dataDir,
    hostDataDir: deps.hostDataDir,
  });
  const cdpClient = deps.cdpClient ?? new CdpClient();
  const chromeLifecycle = new ChromeLifecycleManager(dockerClient, profileVolumes, cdpClient, {
    chromeProxy: deps.chromeProxy,
    chromeProxyBypass: deps.chromeProxyBypass,
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ManagerError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
        },
        statusCode: err.statusCode,
      });
    }
    const status = (err as { statusCode?: number })?.statusCode ?? 500;
    return reply.status(status).send({
      error: {
        code: "UNKNOWN_ERROR",
        message: err instanceof Error ? err.message : String(err),
      },
      statusCode: status,
    });
  });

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
    const dockerOk = await dockerClient.ping();
    return {
      status: dockerOk ? "ok" : "degraded",
      service: "browser-manager",
      dockerOk,
      timestamp: new Date().toISOString(),
    };
  });

  registerChromeRoutes(app, {
    profileVolumes,
    chromeLifecycle,
    cdpClient,
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.BROWSER_MANAGER_PORT ?? 3002);
  const app = buildBrowserManagerServer();
  app.listen({ port, host: "0.0.0.0" }).catch((err) => {
    console.error("Failed to start browser-manager:", err);
    process.exit(1);
  });
}
