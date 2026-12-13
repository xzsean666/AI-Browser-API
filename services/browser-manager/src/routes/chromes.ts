import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  BrowserTypeSchema,
  ChromeWindowRequestSchema,
  SafeIdentifierSchema,
} from "@ai-browser/contracts";
import type { CdpClient } from "../cdp-client";
import { type ChromeLifecycleManager, chromeContainerName, validateChromeId } from "../chrome-lifecycle";
import { ManagerError } from "../docker-client";
import type { ProfileVolumeManager } from "../profile-volumes";

const EnsureProfileInternalSchema = z.object({
  browserType: BrowserTypeSchema.optional().default("chrome"),
});

const DeleteProfileQuerySchema = z.object({
  browserType: BrowserTypeSchema.optional().default("chrome"),
});

const CreateChromeInternalSchema = z.object({
  chromeId: SafeIdentifierSchema,
  profileId: SafeIdentifierSchema,
  browserType: BrowserTypeSchema.optional().default("chrome"),
  autoStart: z.boolean().optional().default(true),
  proxyUrl: z.string().max(500).nullable().optional(),
  proxyBypass: z.string().max(1000).nullable().optional(),
});

const RecreateChromeInternalSchema = z.object({
  profileId: SafeIdentifierSchema.optional(),
  browserType: BrowserTypeSchema.optional(),
  autoStart: z.boolean().optional(),
  proxyUrl: z.string().max(500).nullable().optional(),
  proxyBypass: z.string().max(1000).nullable().optional(),
});

const TestProxyBodySchema = z.object({
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  timeoutMs: z.number().int().min(200).max(15_000).optional(),
});

const OpenTabBodySchema = z.object({
  url: z.string().url().optional(),
});

export function registerChromeRoutes(
  app: FastifyInstance,
  deps: {
    profileVolumes: ProfileVolumeManager;
    chromeLifecycle: ChromeLifecycleManager;
    cdpClient: CdpClient;
  },
): void {
  const { profileVolumes, chromeLifecycle, cdpClient } = deps;

  app.post<{ Params: { profileId: string } }>(
    "/internal/profiles/:profileId/ensure",
    async (req) => {
      const parsed = EnsureProfileInternalSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ManagerError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid payload");
      }
      return profileVolumes.ensureProfileVolume(req.params.profileId, parsed.data.browserType);
    },
  );

  app.delete<{ Params: { profileId: string } }>(
    "/internal/profiles/:profileId",
    async (req) => {
      const parsed = DeleteProfileQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        throw new ManagerError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid query");
      }
      return profileVolumes.deleteProfileVolume(req.params.profileId, parsed.data.browserType);
    },
  );

  app.post("/internal/chromes", async (req, reply) => {
    const parsed = CreateChromeInternalSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ManagerError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid payload");
    }
    const created = await chromeLifecycle.createChrome(parsed.data);
    return reply.status(201).send(created);
  });

  app.get<{ Params: { id: string } }>("/internal/chromes/:id/status", async (req) => {
    return chromeLifecycle.getStatus(req.params.id);
  });

  app.post<{ Params: { id: string } }>("/internal/chromes/:id/start", async (req) => {
    return chromeLifecycle.startChrome(req.params.id);
  });

  app.post<{ Params: { id: string } }>("/internal/chromes/:id/stop", async (req) => {
    return chromeLifecycle.stopChrome(req.params.id);
  });

  app.post<{ Params: { id: string } }>("/internal/chromes/:id/restart", async (req) => {
    return chromeLifecycle.restartChrome(req.params.id);
  });

  app.post<{ Params: { id: string } }>("/internal/chromes/:id/recreate", async (req) => {
    const parsed = RecreateChromeInternalSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new ManagerError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid payload");
    }
    return chromeLifecycle.recreateChrome({
      chromeId: req.params.id,
      ...parsed.data,
    });
  });

  app.post("/internal/proxies/test", async (req) => {
    const parsed = TestProxyBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new ManagerError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid proxy test payload");
    }
    return chromeLifecycle.testProxyConnectivity(
      parsed.data.host,
      parsed.data.port,
      parsed.data.timeoutMs,
    );
  });

  app.delete<{ Params: { id: string } }>("/internal/chromes/:id", async (req) => {
    return chromeLifecycle.deleteChrome(req.params.id);
  });

  app.get<{ Params: { id: string } }>("/internal/chromes/:id/tabs", async (req) => {
    const safeId = validateChromeId(req.params.id);
    return cdpClient.listTabs(chromeContainerName(safeId), 9222);
  });

  app.post<{ Params: { id: string } }>("/internal/chromes/:id/tabs", async (req) => {
    const safeId = validateChromeId(req.params.id);
    const parsed = OpenTabBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new ManagerError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "Invalid tab payload");
    }
    return cdpClient.openTab(chromeContainerName(safeId), 9222, parsed.data.url);
  });

  app.delete<{ Params: { id: string; tabId: string } }>(
    "/internal/chromes/:id/tabs/:tabId",
    async (req) => {
      const safeId = validateChromeId(req.params.id);
      return cdpClient.closeTab(chromeContainerName(safeId), 9222, req.params.tabId);
    },
  );

  app.post<{ Params: { id: string } }>("/internal/chromes/:id/window", async (req) => {
    const safeId = validateChromeId(req.params.id);
    const parsed = ChromeWindowRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw new ManagerError(
        400,
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid window action payload",
      );
    }
    return cdpClient.setWindowState(chromeContainerName(safeId), 9222, parsed.data.action);
  });

  app.get<{ Params: { id: string }; Querystring: { browserType?: string } }>(
    "/internal/chromes/:id/downloads",
    async (req) => {
      const safeId = validateChromeId(req.params.id);
      const browserType = req.query?.browserType ?? "chrome";
      return profileVolumes.listDownloads(safeId, browserType);
    },
  );

  app.get<{ Params: { id: string; filename: string }; Querystring: { browserType?: string } }>(
    "/internal/chromes/:id/downloads/:filename",
    async (req, reply) => {
      const safeId = validateChromeId(req.params.id);
      const browserType = req.query?.browserType ?? "chrome";
      const file = await profileVolumes.readDownloadFile(safeId, req.params.filename, browserType);
      reply.header("Content-Type", "application/octet-stream");
      reply.header("Content-Length", String(file.sizeBytes));
      reply.header("X-Download-Filename", file.filename);
      return reply.send(file.buffer);
    },
  );

  app.delete<{ Params: { id: string; filename: string }; Querystring: { browserType?: string } }>(
    "/internal/chromes/:id/downloads/:filename",
    async (req) => {
      const safeId = validateChromeId(req.params.id);
      const browserType = req.query?.browserType ?? "chrome";
      return profileVolumes.deleteDownloadFile(safeId, req.params.filename, browserType);
    },
  );
}
