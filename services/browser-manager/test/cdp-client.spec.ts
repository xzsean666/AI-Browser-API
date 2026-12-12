import { describe, expect, it, vi } from "vitest";
import { CdpClient } from "../src/cdp-client";

describe("CdpClient", () => {
  it("lists only page targets, opens a new tab, and closes tabs", async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/json/version")) {
        return new Response(
          JSON.stringify({ webSocketDebuggerUrl: "ws://ai-browser-chrome-1:9222/devtools/browser/abc" }),
          { status: 200 },
        );
      }
      if (url.endsWith("/json/list")) {
        return new Response(
          JSON.stringify([
            { id: "T1", type: "page", title: "Home", url: "https://example.com" },
            { id: "SW1", type: "service_worker", title: "sw", url: "https://example.com/sw.js" },
          ]),
          { status: 200 },
        );
      }
      if (url.includes("/json/new")) {
        expect(init?.method).toBe("PUT");
        return new Response(
          JSON.stringify({ id: "T2", type: "page", title: "", url: "https://example.org/" }),
          { status: 200 },
        );
      }
      if (url.endsWith("/json/close/T2")) {
        return new Response("Target is closing", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const cdp = new CdpClient(fetchMock);
    const ver = await cdp.waitForReady("ai-browser-chrome-1", 9222, 1000);
    expect(ver.webSocketDebuggerUrl).toContain("ws://");

    const tabs = await cdp.listTabs("ai-browser-chrome-1", 9222);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]?.targetId).toBe("T1");

    const opened = await cdp.openTab("ai-browser-chrome-1", 9222, "https://example.org/");
    expect(opened.targetId).toBe("T2");

    const closed = await cdp.closeTab("ai-browser-chrome-1", 9222, "T2");
    expect(closed.closed).toBe(true);
  });
});
