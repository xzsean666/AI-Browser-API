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

    const proxyReq = new NextRequest("http://localhost:3000/api/backend/chromes?limit=10", {
      headers: { cookie: cookiePair },
    });
    const proxyRes = await proxyGet(proxyReq, {
      params: Promise.resolve({ path: ["chromes"] }),
    });
    expect(proxyRes.status).toBe(200);
    expect(await proxyRes.json()).toEqual([{ id: "chr_1" }]);

    const logoutRes = await authDelete();
    expect(logoutRes.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
