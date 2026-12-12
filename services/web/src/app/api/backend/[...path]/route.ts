import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  getApiInternalUrl,
  unsealSessionToken,
  validateProxyPathSegments,
} from "@/lib/session";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ path: string[] }> };

async function proxyRequest(req: NextRequest, context: RouteContext): Promise<Response> {
  const resolved = await context.params;
  const rawSegments = resolved.path ?? [];
  const safePath = validateProxyPathSegments(rawSegments);
  if (!safePath) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid backend proxy path" } },
      { status: 400 },
    );
  }

  const sessionCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const token = unsealSessionToken(sessionCookie);
  if (!token) {
    return NextResponse.json(
      { error: { code: "LOGIN_REQUIRED", message: "Authentication required" } },
      { status: 401 },
    );
  }

  const reqUrl = new URL(req.url);
  const upstreamUrl = `${getApiInternalUrl()}/api/v1/${safePath}${reqUrl.search}`;

  const headers = new Headers();
  headers.set("Authorization", `Bearer ${token}`);
  const contentType = req.headers.get("content-type");
  if (contentType) {
    headers.set("Content-Type", contentType);
  }
  const accept = req.headers.get("accept");
  if (accept) {
    headers.set("Accept", accept);
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
      cache: "no-store",
      redirect: "manual",
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: {
          code: "UNKNOWN_ERROR",
          message: `Upstream API request failed: ${err instanceof Error ? err.message : String(err)}`,
        },
      },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  const upstreamContentType = upstream.headers.get("content-type");
  if (upstreamContentType) {
    responseHeaders.set("Content-Type", upstreamContentType);
  }
  for (const passthroughHeader of [
    "content-disposition",
    "content-length",
    "x-content-type-options",
  ]) {
    const val = upstream.headers.get(passthroughHeader);
    if (val) {
      responseHeaders.set(passthroughHeader, val);
    }
  }
  const cacheControl = upstream.headers.get("cache-control");
  if (cacheControl) {
    responseHeaders.set("Cache-Control", cacheControl);
  } else if (upstreamContentType?.includes("text/event-stream")) {
    responseHeaders.set("Cache-Control", "no-cache, no-transform");
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  return proxyRequest(req, ctx);
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  return proxyRequest(req, ctx);
}

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<Response> {
  return proxyRequest(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: RouteContext): Promise<Response> {
  return proxyRequest(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<Response> {
  return proxyRequest(req, ctx);
}
