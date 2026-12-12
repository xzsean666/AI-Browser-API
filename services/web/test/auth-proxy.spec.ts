import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as authDelete, GET as authGet, POST as authPost } from "../src/app/api/auth/route";
import { GET as proxyGet } from "../src/app/api/backend/[...path]/route";
import { SESSION_COOKIE_NAME, sealSessionToken, validateProxyPathSegments } from "../src/lib/session";

describe("Web BFF Auth & Backend Proxy Security", () => {
  const prevSecret = process.env.WEB_SESSION_SECRET;
  const prevApiUrl = process.env.API_INTERNAL_URL;

  beforeEach(() => {
    process.env.WEB_SESSION_SECRET = "super-secret-session-key-1234567890";
    process.env.API_INTERNAL_URL = "http://api.internal:3001";
  });

  afterEach(() => {
    process.env.WEB_SESSION_SECRET = prevSecret;
    process.env.API_INTERNAL_URL = prevApiUrl;
    vi.restoreAllMocks();
  });

  it("rejects unauthenticated /api/backend/* requests with 401 and path traversal with 400", async () => {
    expect(validateProxyPathSegments(["..", "etc", "passwd"])).toBeNull();
    expect(validateProxyPathSegments(["%2e%2e", "secret"])).toBeNull();
    expect(validateProxyPathSegments(["https://evil.com"])).toBeNull();
    expect(validateProxyPathSegments(["chromes", "chr_1", "start"])).toBe("chromes/chr_1/start");
    expect(validateProxyPathSegments(["chromes", "chr_1", "downloads", "report (1).pdf"])).toBe(
      "chromes/chr_1/downloads/report%20(1).pdf",
    );
    expect(validateProxyPathSegments(["chromes", "chr_1", "downloads", "订单 2026.csv"])).toBe(
      "chromes/chr_1/downloads/%E8%AE%A2%E5%8D%95%202026.csv",
    );
    expect(validateProxyPathSegments(["chromes", "chr_1", "downloads", ".env"])).toBeNull();

    const unauthReq = new NextRequest("http://localhost:3000/api/backend/chromes");
    const unauthRes = await proxyGet(unauthReq, {
      params: Promise.resolve({ path: ["chromes"] }),
    });
    expect(unauthRes.status).toBe(401);

    const cookie = sealSessionToken("api-tok-123");
    const badPathReq = new NextRequest("http://localhost:3000/api/backend/../etc", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie}` },
    });
    const badPathRes = await proxyGet(badPathReq, {
      params: Promise.resolve({ path: ["..", "etc"] }),
    });
    expect(badPathRes.status).toBe(400);
  });

  it("verifies token against /api/v1/auth/verify, sets httpOnly cookie, and proxies backend requests", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url === "http://api.internal:3001/api/v1/auth/verify") {
        if (headers.get("Authorization") === "Bearer valid-admin-token") {
          return new Response(JSON.stringify({ valid: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: { code: "PERMISSION_DENIED" } }), { status: 401 });
      }
      if (url === "http://api.internal:3001/api/v1/chromes?limit=10") {
        expect(headers.get("Authorization")).toBe("Bearer valid-admin-token");
        return new Response(JSON.stringify([{ id: "chr_1" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "http://api.internal:3001/api/v1/chromes/chr_1/downloads/report%20(1).pdf") {
        return new Response("pdf-bytes", {
          status: 200,
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Disposition": 'attachment; filename="report__1_.pdf"',
            "Content-Length": "9",
          },
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const badLoginReq = new NextRequest("http://localhost:3000/api/auth", {
      method: "POST",
      body: JSON.stringify({ token: "wrong" }),
    });
    const badLoginRes = await authPost(badLoginReq);
    expect(badLoginRes.status).toBe(401);

    const loginReq = new NextRequest("http://localhost:3000/api/auth", {
      method: "POST",
      body: JSON.stringify({ token: "valid-admin-token" }),
    });
    const loginRes = await authPost(loginReq);
    expect(loginRes.status).toBe(200);
    const setCookieHeader = loginRes.headers.get("set-cookie") ?? "";
    expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookieHeader.toLowerCase()).toContain("httponly");
    expect(setCookieHeader).not.toContain("valid-admin-token");

    const cookiePair = setCookieHeader.split(";")[0] ?? "";
    const statusReq = new NextRequest("http://localhost:3000/api/auth", {
      headers: { cookie: cookiePair },
    });
    const statusRes = await authGet(statusReq);
    expect(await statusRes.json()).toEqual({ authenticated: true });

    process.env.NEXT_PUBLIC_API_WS_URL = "same-origin";
    try {
      const statusWithWsRes = await authGet(statusReq);
      expect(await statusWithWsRes.json()).toEqual({
        authenticated: true,
        apiWsUrl: "same-origin",
      });
    } finally {
      delete process.env.NEXT_PUBLIC_API_WS_URL;
    }

    const proxyReq = new NextRequest("http://localhost:3000/api/backend/chromes?limit=10", {
      headers: { cookie: cookiePair },
    });
    const proxyRes = await proxyGet(proxyReq, {
      params: Promise.resolve({ path: ["chromes"] }),
    });
    expect(proxyRes.status).toBe(200);
    expect(await proxyRes.json()).toEqual([{ id: "chr_1" }]);

    const dlReq = new NextRequest(
      "http://localhost:3000/api/backend/chromes/chr_1/downloads/report%20(1).pdf",
      { headers: { cookie: cookiePair } },
    );
    const dlRes = await proxyGet(dlReq, {
      params: Promise.resolve({ path: ["chromes", "chr_1", "downloads", "report (1).pdf"] }),
    });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-disposition")).toContain("attachment");
    expect(dlRes.headers.get("content-length")).toBe("9");

    const logoutRes = await authDelete();
    expect(logoutRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });
});
