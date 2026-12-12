import { Controller, Get, Header, Inject, Optional } from "@nestjs/common";
import { Public } from "../common/api-auth.guard";
import { KvdbService } from "../kvdb/kvdb.service";

export interface HealthStatusPayload {
  status: "ok" | "degraded";
  service: string;
  version: string;
  timestamp: string;
  kvdb?: {
    ok: boolean;
    provider: string;
    latencyMs: number;
    reads: number;
    writes: number;
    deletes: number;
    error?: string;
  };
}

@Controller()
export class HealthController {
  constructor(
    @Optional() @Inject(KvdbService) private readonly kvdb?: KvdbService,
  ) {}

  @Public()
  @Get("health")
  async getHealth(): Promise<HealthStatusPayload> {
    if (!this.kvdb) {
      return {
        status: "ok",
        service: "ai-browser-api",
        version: process.env.npm_package_version ?? "0.1.0",
        timestamp: new Date().toISOString(),
      };
    }

    const probe = await this.kvdb.healthCheck();
    return {
      status: probe.ok ? "ok" : "degraded",
      service: "ai-browser-api",
      version: process.env.npm_package_version ?? "0.1.0",
      timestamp: new Date().toISOString(),
      kvdb: {
        ok: probe.ok,
        provider: probe.provider,
        latencyMs: probe.latencyMs,
        reads: probe.metrics.reads,
        writes: probe.metrics.writes,
        deletes: probe.metrics.deletes,
        ...(probe.error ? { error: probe.error } : {}),
      },
    };
  }

  @Get("auth/verify")
  verifyAuth(): { valid: true; timestamp: string } {
    return {
      valid: true,
      timestamp: new Date().toISOString(),
    };
  }

  @Get("metrics")
  @Header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
  async getMetrics(): Promise<string> {
    if (!this.kvdb) {
      return "# HELP ai_browser_up API process availability\n# TYPE ai_browser_up gauge\nai_browser_up 1\n";
    }

    const [metrics, queueStats, chromes] = await Promise.all([
      Promise.resolve(this.kvdb.getMetrics()),
      this.kvdb.taskQueue.getStats().catch(() => ({
        waiting: 0,
        active: 0,
        delayed: 0,
        completed: 0,
        failed: 0,
      })),
      this.kvdb.chromes.findRecords().catch(() => []),
    ]);

    const chromeCounts: Record<string, number> = {
      running: 0,
      stopped: 0,
      created: 0,
      starting: 0,
      error: 0,
    };
    for (const c of chromes) {
      const st = c.value.status;
      chromeCounts[st] = (chromeCounts[st] ?? 0) + 1;
    }

    const lines = [
      "# HELP ai_browser_up API process availability",
      "# TYPE ai_browser_up gauge",
      "ai_browser_up 1",
      "# HELP ai_browser_kvdb_reads_total Total KVDB read operations",
      "# TYPE ai_browser_kvdb_reads_total counter",
      `ai_browser_kvdb_reads_total ${metrics.reads}`,
      "# HELP ai_browser_kvdb_writes_total Total KVDB write operations",
      "# TYPE ai_browser_kvdb_writes_total counter",
      `ai_browser_kvdb_writes_total ${metrics.writes}`,
      "# HELP ai_browser_kvdb_deletes_total Total KVDB delete operations",
      "# TYPE ai_browser_kvdb_deletes_total counter",
      `ai_browser_kvdb_deletes_total ${metrics.deletes}`,
      "# HELP ai_browser_task_queue_jobs Task count by queue state",
      "# TYPE ai_browser_task_queue_jobs gauge",
      `ai_browser_task_queue_jobs{state="waiting"} ${queueStats.waiting}`,
      `ai_browser_task_queue_jobs{state="active"} ${queueStats.active}`,
      `ai_browser_task_queue_jobs{state="delayed"} ${queueStats.delayed}`,
      `ai_browser_task_queue_jobs{state="completed"} ${queueStats.completed}`,
      `ai_browser_task_queue_jobs{state="failed"} ${queueStats.failed}`,
      "# HELP ai_browser_chromes Chrome instance count by status",
      "# TYPE ai_browser_chromes gauge",
      ...Object.entries(chromeCounts).map(
        ([status, count]) => `ai_browser_chromes{status="${status}"} ${count}`,
      ),
    ];

    return `${lines.join("\n")}\n`;
  }
}
