import { describe, expect, it, vi } from "vitest";
import { executeActionSequence, type PlaywrightPageLike } from "../src/action-executor";

function createMockPage(): PlaywrightPageLike {
  let currentUrl = "about:blank";
  return {
    url: () => currentUrl,
    title: vi.fn().mockResolvedValue("Orders Admin"),
    goto: vi.fn().mockImplementation(async (url: string) => {
      currentUrl = url;
      return { status: () => 200 };
    }),
    click: vi.fn().mockResolvedValue(undefined),
    fill: vi.fn().mockResolvedValue(undefined),
    selectOption: vi.fn().mockResolvedValue(["admin"]),
    press: vi.fn().mockResolvedValue(undefined),
    keyboard: { press: vi.fn().mockResolvedValue(undefined) },
    waitForSelector: vi.fn().mockResolvedValue(undefined),
    waitForTimeout: vi.fn().mockResolvedValue(undefined),
    evaluate: vi.fn().mockResolvedValue("Dashboard loaded"),
    textContent: vi.fn().mockResolvedValue("$199.00"),
    getAttribute: vi.fn().mockResolvedValue("val"),
    locator: vi.fn().mockReturnValue({
      allTextContents: vi.fn().mockResolvedValue(["a", "b"]),
      screenshot: vi.fn().mockResolvedValue(Buffer.from("png-el")),
      scrollIntoViewIfNeeded: vi.fn().mockResolvedValue(undefined),
    }),
    content: vi.fn().mockResolvedValue("<html><body>ok</body></html>"),
    screenshot: vi.fn().mockResolvedValue(Buffer.from("png-page")),
  };
}

describe("executeActionSequence", () => {
  it("executes all 10 Action DSL instructions and returns inline artifacts", async () => {
    const page = createMockPage();
    const res = await executeActionSequence({
      taskId: "tsk_all_10",
      page,
      targetId: "TAB1",
      maxSteps: 20,
      actions: [
        { type: "goto", url: "https://example.com/orders", waitUntil: "load" },
        { type: "waitFor", selector: "#table", durationMs: 50 },
        { type: "fill", selector: "#search", value: "ORD-1", clear: true },
        { type: "select", selector: "#status", values: "paid" },
        { type: "press", selector: "#search", key: "Enter" },
        { type: "scroll", direction: "down", amount: 300 },
        { type: "click", selector: "#refresh" },
        { type: "extract", selector: ".amount", key: "amount" },
        { type: "snapshot", includeText: true, includeHtml: false },
        { type: "screenshot", fullPage: true },
      ],
    });

    expect(res.executionStatus).toBe("completed");
    expect(res.executionLog).toHaveLength(10);
    expect(res.data).toEqual({ amount: "$199.00" });
    expect(res.artifacts.some((a) => a.type === "snapshot")).toBe(true);
    expect(res.artifacts.some((a) => a.type === "screenshot")).toBe(true);
  });

  it("pauses before executing a sensitive action and returns needs_human", async () => {
    const page = createMockPage();
    const res = await executeActionSequence({
      taskId: "tsk_sens",
      page,
      targetId: "TAB1",
      maxSteps: 10,
      actions: [
        { type: "goto", url: "https://example.com/checkout" },
        { type: "click", selector: "#pay-now", sensitive: true, description: "Confirm payment" },
      ],
    });

    expect(res.executionStatus).toBe("needs_human");
    expect(res.humanReason).toBe("sensitive_action");
    expect(page.click).not.toHaveBeenCalled();
    expect(res.executionLog.at(-1)?.status).toBe("paused");
  });
});
