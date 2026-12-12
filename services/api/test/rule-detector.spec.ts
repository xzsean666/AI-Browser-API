import { describe, expect, it } from "vitest";
import { detectExecutionRules } from "../src/verifier/rule-detector";

describe("RuleDetector", () => {
  it("flags login redirect and captcha pages instead of false success", () => {
    const loginRes = detectExecutionRules({
      taskId: "t1",
      executionStatus: "completed",
      finalUrl: "https://admin.example.com/login?next=/orders",
      pageTitle: "Sign In",
      pageTextSnippet: "Please sign in to continue",
      httpStatus: 200,
      artifacts: [],
      executionLog: [],
    });
    expect(loginRes.passed).toBe(false);
    expect(loginRes.detectedCode).toBe("LOGIN_REQUIRED");
    expect(loginRes.requiresHumanStatus).toBe("waiting_login");

    const captchaRes = detectExecutionRules({
      taskId: "t2",
      executionStatus: "completed",
      finalUrl: "https://example.com/orders",
      pageTitle: "Security Check",
      pageTextSnippet: "Please complete the reCAPTCHA to verify you are human",
      httpStatus: 200,
      artifacts: [],
      executionLog: [],
    });
    expect(captchaRes.passed).toBe(false);
    expect(captchaRes.detectedCode).toBe("CAPTCHA_REQUIRED");
    expect(captchaRes.requiresHumanStatus).toBe("waiting_verification");
  });

  it("validates extractionSchema and passes healthy responses", () => {
    const schemaFail = detectExecutionRules(
      {
        taskId: "t3",
        executionStatus: "completed",
        finalUrl: "https://example.com/orders",
        pageTitle: "Orders",
        pageTextSnippet: "Total 10 orders",
        httpStatus: 200,
        data: { wrongField: 123 },
        artifacts: [],
        executionLog: [],
      },
      {
        type: "object",
        required: ["orders"],
        properties: { orders: { type: "array" } },
      },
    );
    expect(schemaFail.passed).toBe(false);
    expect(schemaFail.detectedCode).toBe("TASK_GOAL_NOT_MET");

    const pass = detectExecutionRules(
      {
        taskId: "t4",
        executionStatus: "completed",
        finalUrl: "https://example.com/orders",
        pageTitle: "Orders",
        pageTextSnippet: "Recent 10 orders",
        httpStatus: 200,
        data: { orders: [{ id: "1" }] },
        artifacts: [],
        executionLog: [],
      },
      {
        type: "object",
        required: ["orders"],
        properties: { orders: { type: "array" } },
      },
    );
    expect(pass.passed).toBe(true);
  });
});
