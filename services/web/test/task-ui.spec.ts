import { describe, expect, it } from "vitest";
import {
  buildTaskCurlCommand,
  buildUpdateModelPayload,
  classifyModelEndpoint,
  describeTaskStatus,
  formatBytes,
  formatModelOptionLabel,
  formatShortTimestamp,
  getHumanInterventionActions,
  getProviderPreset,
  isTaskLiveStatus,
  resolveAutoModelSummary,
  toBffArtifactUrl,
} from "../src/lib/ui-helpers";
import { buildCreateTaskPayload } from "../src/components/TaskSubmitForm";

describe("Task & Model UI Helpers", () => {
  it("builds valid natural and actions CreateTask payloads", () => {
    const nat = buildCreateTaskPayload({
      chromeId: "chr_1",
      mode: "natural",
      instruction: "Read latest 5 orders",
      actionsJson: "[]",
      modelId: "mod_1",
      modelName: "nvidia/nemotron-3.5-lightning-30b-a3b",
      engineId: "",
      priority: 10,
      idempotencyKey: "req-1",
    });
    expect(nat.mode).toBe("natural");
    expect(nat.instruction).toBe("Read latest 5 orders");
    expect(nat.modelName).toBe("nvidia/nemotron-3.5-lightning-30b-a3b");

    const act = buildCreateTaskPayload({
      chromeId: "chr_1",
      mode: "actions",
      instruction: "",
      actionsJson: JSON.stringify([{ type: "goto", url: "https://example.com" }]),
      modelId: "",
      engineId: "playwright",
      priority: 5,
      idempotencyKey: "",
      strictVerification: true,
      closeTabOnComplete: false,
      sensitiveActionsText: "pay, submit",
      verificationMode: "hybrid",
    });
    expect(act.mode).toBe("actions");
    expect(act.actions).toHaveLength(1);
    expect(act.strictVerification).toBe(true);
    expect(act.closeTabOnComplete).toBe(false);
    expect(act.sensitiveActions).toEqual(["pay", "submit"]);
    expect(act.verificationMode).toBe("hybrid");
  });

  it("exposes Resume for waiting_login/verification, Approve/Reject for waiting_human, and preserves model secrets", () => {
    expect(getHumanInterventionActions("waiting_login")).toEqual({
      showResume: true,
      showApproveReject: false,
    });
    expect(getHumanInterventionActions("waiting_verification")).toEqual({
      showResume: true,
      showApproveReject: false,
    });
    expect(getHumanInterventionActions("waiting_human")).toEqual({
      showResume: false,
      showApproveReject: true,
    });

    expect(toBffArtifactUrl("/api/v1/artifacts/art_123")).toBe("/api/backend/artifacts/art_123");

    const updateNoKey = buildUpdateModelPayload({
      name: "DeepSeek",
      provider: "deepseek",
      modelName: "deepseek-chat",
      baseUrl: "",
      apiKey: "   ",
    });
    expect("apiKey" in updateNoKey).toBe(false);

    expect(getProviderPreset("nvidia").defaultBaseUrl).toBe("https://integrate.api.nvidia.com/v1");
    expect(classifyModelEndpoint({ provider: "nvidia", baseUrl: "https://integrate.api.nvidia.com/v1" })).toBe("official");
    expect(classifyModelEndpoint({ provider: "openai_compatible", baseUrl: "https://custom.proxy/v1" })).toBe("custom");
    expect(classifyModelEndpoint({ provider: "openai", baseUrl: "https://relay.example.com/v1" })).toBe("custom");

    const now = "2026-12-12T00:00:00.000Z";
    const summary = resolveAutoModelSummary(
      "chr_1",
      [
        {
          id: "chr_1",
          name: "Chrome 1",
          browserType: "chrome",
          profileId: "prof_1",
          containerName: "ai-browser-chrome-chr_1",
          status: "running",
          controlMode: "idle",
          createdAt: now,
          updatedAt: now,
        },
      ],
      [
        {
          id: "prof_1",
          name: "Prof 1",
          browserType: "chrome",
          volumeName: "./data/browsers/chrome/profiles/prof_1",
          boundChromeId: "chr_1",
          defaultModelId: "mod_nv",
          status: "bound",
          createdAt: now,
          updatedAt: now,
        },
      ],
      [
        {
          id: "mod_ds",
          name: "Global DS",
          provider: "deepseek",
          modelName: "deepseek-chat",
          baseUrl: null,
          apiKeyMasked: "sk-****1111",
          isDefault: true,
          timeoutMs: 60000,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "mod_nv",
          name: "NVIDIA NIM",
          provider: "nvidia",
          modelName: "meta/llama-3.3-70b-instruct",
          baseUrl: "https://integrate.api.nvidia.com/v1",
          apiKeyMasked: "nvapi-****2222",
          isDefault: false,
          timeoutMs: 60000,
          createdAt: now,
          updatedAt: now,
        },
      ],
    );
    expect(summary).toBe("Auto (Profile Key: NVIDIA NIM — nvidia/meta/llama-3.3-70b-instruct)");
  });

  it("formats task status badges, byte sizes, and short timestamps cleanly", () => {
    expect(describeTaskStatus("running")).toEqual({ badgeClass: "accent", pulse: true });
    expect(describeTaskStatus("success")).toEqual({ badgeClass: "ok", pulse: false });
    expect(describeTaskStatus("failed")).toEqual({ badgeClass: "err", pulse: false });
    expect(describeTaskStatus("waiting_human")).toEqual({ badgeClass: "warn", pulse: true });
    expect(describeTaskStatus("queued")).toEqual({ badgeClass: "warn", pulse: false });

    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.00 MB");

    expect(formatShortTimestamp("2026-12-12T08:30:15.123Z")).toBe("2026-12-12 08:30:15");
    expect(formatShortTimestamp("invalid-date")).toBe("invalid-date");

    const curl = buildTaskCurlCommand({
      chromeId: "chr_1",
      tabId: null,
      mode: "natural",
      engine: "browser-use",
      modelId: "mod_1",
      model: "deepseek-chat",
      instruction: "Check today's orders",
      actions: null,
    });
    expect(curl).toContain("POST 'http://localhost:3001/api/v1/tasks'");
    expect(curl).toContain("Bearer $API_TOKEN");
    expect(curl).toContain("Check today'\\''s orders");

    expect(
      formatModelOptionLabel({
        name: "AI1",
        provider: "openai",
        modelName: "gpt-4o",
        keyFingerprint: "abcdef123456",
        apiKeyMasked: "sk-****9999",
      }),
    ).toBe("AI1 (openai/gpt-4o · Key #abcdef)");
    expect(isTaskLiveStatus("running")).toBe(true);
    expect(isTaskLiveStatus("verifying")).toBe(true);
    expect(isTaskLiveStatus("waiting_human")).toBe(true);
    expect(isTaskLiveStatus("success")).toBe(false);
  });
});
