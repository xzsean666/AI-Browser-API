import { describe, expect, it } from "vitest";
import { ActionDSLSchema, ActionListSchema } from "../src/index";

describe("Action DSL v1 Validation", () => {
  it("parses all 10 supported atomic action types", () => {
    const actions = ActionListSchema.parse([
      { type: "goto", url: "https://example.com/login", waitUntil: "networkidle" },
      { type: "waitFor", selector: "#email", state: "visible", timeoutMs: 5000 },
      { type: "fill", selector: "#email", value: "user@example.com", clear: true },
      { type: "select", selector: "#role", values: ["admin"] },
      { type: "press", selector: "#email", key: "Tab" },
      { type: "scroll", direction: "down", amount: 500 },
      { type: "click", selector: "#submit", sensitive: true, description: "Submit order" },
      { type: "extract", selector: ".total", key: "orderTotal" },
      { type: "snapshot", includeText: true },
      { type: "screenshot", fullPage: true },
    ]);

    expect(actions).toHaveLength(10);
  });

  it("rejects invalid action URLs, unknown action types, and empty waitFor", () => {
    expect(() =>
      ActionDSLSchema.parse({ type: "goto", url: "not-a-valid-url" }),
    ).toThrow();

    expect(() =>
      ActionDSLSchema.parse({ type: "eval", code: "alert(1)" }),
    ).toThrow();

    expect(() =>
      ActionDSLSchema.parse({ type: "waitFor" }),
    ).toThrow();
  });
});
