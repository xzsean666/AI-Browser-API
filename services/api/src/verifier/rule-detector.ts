import type { EngineExecuteResponse, ErrorCode } from "@ai-browser/contracts";

export interface RuleDetectionOutcome {
  passed: boolean;
  detectedCode: ErrorCode | null;
  requiresHumanStatus: "waiting_login" | "waiting_verification" | null;
  reason: string;
  checks: Array<{ name: string; passed: boolean; detail?: string }>;
}

const CAPTCHA_PATTERNS = [
  /captcha/i,
  /recaptcha/i,
  /hcaptcha/i,
  /cf-turnstile/i,
  /turnstile/i,
  /verify\s+you\s+are\s+(?:a\s+)?human/i,
  /are\s+you\s+a\s+robot/i,
  /请完成安全验证/,
  /人机验证/,
  /验证码/,
  /滑块验证/,
];

const MFA_PATTERNS = [
  /two-factor/i,
  /2fa/i,
  /multi-factor/i,
  /authenticator\s+code/i,
  /one-time\s+passcode/i,
  /verification\s+code/i,
  /enter\s+(?:the\s+)?otp/i,
  /短信验证码/,
  /动态口令/,
  /二次验证/,
];

const LOGIN_EXPIRED_PATTERNS = [
  /session\s+expired/i,
  /token\s+expired/i,
  /logged\s+out/i,
  /登录已过期/,
  /登录已失效/,
  /会话已过期/,
  /请重新登录/,
];

const LOGIN_REQUIRED_URL_PATTERNS = [
  /\/login(?:[/?#]|$)/i,
  /\/signin(?:[/?#]|$)/i,
  /\/sign-in(?:[/?#]|$)/i,
  /\/auth\/login/i,
  /\/sso\//i,
];

const LOGIN_REQUIRED_TEXT_PATTERNS = [
  /please\s+sign\s+in/i,
  /please\s+log\s+in/i,
  /sign\s+in\s+to\s+continue/i,
  /log\s+in\s+to\s+your\s+account/i,
  /账号密码登录/,
  /扫码登录/,
];

const PERMISSION_DENIED_PATTERNS = [
  /access\s+denied/i,
  /403\s+forbidden/i,
  /permission\s+denied/i,
  /you\s+do\s+not\s+have\s+permission/i,
  /权限不足/,
  /无权访问/,
];

function validateAgainstExtractionSchema(
  data: unknown,
  schema: Record<string, unknown>,
): { valid: boolean; detail?: string } {
  if (data === null || data === undefined) {
    return { valid: false, detail: "Extracted data is empty" };
  }

  const expectedType = schema.type;
  if (expectedType === "object") {
    if (typeof data !== "object" || Array.isArray(data)) {
      return { valid: false, detail: "Expected object data" };
    }
    const obj = data as Record<string, unknown>;
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    for (const key of required) {
      if (!(key in obj) || obj[key] === undefined || obj[key] === null) {
        return { valid: false, detail: `Missing required extracted field '${key}'` };
      }
    }
    const props =
      schema.properties && typeof schema.properties === "object"
        ? (schema.properties as Record<string, { type?: string }>)
        : {};
    for (const [k, def] of Object.entries(props)) {
      if (k in obj && obj[k] !== undefined && obj[k] !== null && def?.type) {
        const val = obj[k];
        if (def.type === "array" && !Array.isArray(val)) {
          return { valid: false, detail: `Field '${k}' must be array` };
        }
        if (def.type === "string" && typeof val !== "string") {
          return { valid: false, detail: `Field '${k}' must be string` };
        }
        if ((def.type === "number" || def.type === "integer") && typeof val !== "number") {
          return { valid: false, detail: `Field '${k}' must be ${def.type}` };
        }
        if (def.type === "boolean" && typeof val !== "boolean") {
          return { valid: false, detail: `Field '${k}' must be boolean` };
        }
      }
    }
  } else if (expectedType === "array" && !Array.isArray(data)) {
    return { valid: false, detail: "Expected array data" };
  }

  return { valid: true };
}

export function detectExecutionRules(
  engineResponse: EngineExecuteResponse,
  extractionSchema?: Record<string, unknown> | null,
): RuleDetectionOutcome {
  const checks: Array<{ name: string; passed: boolean; detail?: string }> = [];
  const url = engineResponse.finalUrl ?? "";
  const title = engineResponse.pageTitle ?? "";
  const snippet = engineResponse.pageTextSnippet ?? "";
  const combinedText = `${title}\n${snippet}`;

  // 1. HTTP status check
  const httpStatus = engineResponse.httpStatus ?? null;
  if (httpStatus !== null) {
    if (httpStatus === 401) {
      checks.push({ name: "http_status", passed: false, detail: "HTTP 401 Unauthorized" });
      return {
        passed: false,
        detectedCode: "LOGIN_REQUIRED",
        requiresHumanStatus: "waiting_login",
        reason: "Target returned HTTP 401 Unauthorized",
        checks,
      };
    }
    if (httpStatus === 403) {
      checks.push({ name: "http_status", passed: false, detail: "HTTP 403 Forbidden" });
      return {
        passed: false,
        detectedCode: "PERMISSION_DENIED",
        requiresHumanStatus: null,
        reason: "Target returned HTTP 403 Forbidden",
        checks,
      };
    }
    if (httpStatus === 404) {
      checks.push({ name: "http_status", passed: false, detail: "HTTP 404 Not Found" });
      return {
        passed: false,
        detectedCode: "PAGE_LOAD_FAILED",
        requiresHumanStatus: null,
        reason: "Target page returned HTTP 404",
        checks,
      };
    }
    if (httpStatus >= 500) {
      checks.push({ name: "http_status", passed: false, detail: `HTTP ${httpStatus}` });
      return {
        passed: false,
        detectedCode: "SITE_ERROR",
        requiresHumanStatus: null,
        reason: `Target site returned HTTP ${httpStatus}`,
        checks,
      };
    }
    checks.push({ name: "http_status", passed: true, detail: `HTTP ${httpStatus}` });
  }

  // 2. Captcha detection
  if (CAPTCHA_PATTERNS.some((p) => p.test(combinedText) || p.test(url))) {
    checks.push({ name: "captcha_check", passed: false, detail: "CAPTCHA challenge detected" });
    return {
      passed: false,
      detectedCode: "CAPTCHA_REQUIRED",
      requiresHumanStatus: "waiting_verification",
      reason: "CAPTCHA verification detected on target page",
      checks,
    };
  }
  checks.push({ name: "captcha_check", passed: true });

  // 3. MFA detection
  if (MFA_PATTERNS.some((p) => p.test(combinedText))) {
    checks.push({ name: "mfa_check", passed: false, detail: "MFA verification detected" });
    return {
      passed: false,
      detectedCode: "MFA_REQUIRED",
      requiresHumanStatus: "waiting_verification",
      reason: "Multi-factor authentication prompt detected on target page",
      checks,
    };
  }
  checks.push({ name: "mfa_check", passed: true });

  // 4. Login expired / login redirect detection
  if (LOGIN_EXPIRED_PATTERNS.some((p) => p.test(combinedText))) {
    checks.push({ name: "login_check", passed: false, detail: "Session expired text detected" });
    return {
      passed: false,
      detectedCode: "LOGIN_EXPIRED",
      requiresHumanStatus: "waiting_login",
      reason: "Login session expired on target site",
      checks,
    };
  }
  if (
    LOGIN_REQUIRED_URL_PATTERNS.some((p) => p.test(url)) ||
    LOGIN_REQUIRED_TEXT_PATTERNS.some((p) => p.test(combinedText))
  ) {
    checks.push({ name: "login_check", passed: false, detail: "Login page detected" });
    return {
      passed: false,
      detectedCode: "LOGIN_REQUIRED",
      requiresHumanStatus: "waiting_login",
      reason: "Target page requires authentication",
      checks,
    };
  }
  checks.push({ name: "login_check", passed: true });

  // 5. Permission denied text check
  if (PERMISSION_DENIED_PATTERNS.some((p) => p.test(combinedText))) {
    checks.push({ name: "permission_check", passed: false, detail: "Permission denied text detected" });
    return {
      passed: false,
      detectedCode: "PERMISSION_DENIED",
      requiresHumanStatus: null,
      reason: "Account lacks permission to access target resource",
      checks,
    };
  }
  checks.push({ name: "permission_check", passed: true });

  // 6. Optional extractionSchema validation
  if (extractionSchema && Object.keys(extractionSchema).length > 0) {
    const schemaRes = validateAgainstExtractionSchema(engineResponse.data, extractionSchema);
    if (!schemaRes.valid) {
      checks.push({
        name: "extraction_schema",
        passed: false,
        detail: schemaRes.detail,
      });
      return {
        passed: false,
        detectedCode: "TASK_GOAL_NOT_MET",
        requiresHumanStatus: null,
        reason: schemaRes.detail ?? "Extracted output did not match extractionSchema",
        checks,
      };
    }
    checks.push({ name: "extraction_schema", passed: true });
  }

  return {
    passed: true,
    detectedCode: null,
    requiresHumanStatus: null,
    reason: "All deterministic verification rules passed",
    checks,
  };
}
