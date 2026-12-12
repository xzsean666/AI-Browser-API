import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  getApiInternalUrl,
  sealSessionToken,
  unsealSessionToken,
} from "@/lib/session";

export const dynamic = "force-dynamic";

function isHttpsRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0]?.trim() === "https";
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const raw = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const token = unsealSessionToken(raw);
  const apiWsUrl = process.env.NEXT_PUBLIC_API_WS_URL?.trim();
  const apiPort = process.env.API_PORT?.trim();
  return NextResponse.json(
    {
      authenticated: Boolean(token),
      ...(apiWsUrl ? { apiWsUrl } : {}),
      ...(apiPort ? { apiPort } : {}),
    },
    { status: 200 },
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: { token?: unknown } | null = null;
  try {
    body = (await req.json()) as { token?: unknown };
  } catch {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" } },
      { status: 400 },
    );
  }

  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!token) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "API token is required" } },
      { status: 400 },
    );
  }

  const apiBase = getApiInternalUrl();
  let verifyResp: Response;
  try {
    verifyResp = await fetch(`${apiBase}/api/v1/auth/verify`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: {
          code: "UNKNOWN_ERROR",
          message: `Failed to reach API auth endpoint: ${err instanceof Error ? err.message : String(err)}`,
        },
      },
      { status: 502 },
    );
  }

  if (!verifyResp.ok) {
    return NextResponse.json(
      { error: { code: "PERMISSION_DENIED", message: "Invalid API token" } },
      { status: 401 },
    );
  }

  const sealed = sealSessionToken(token);
  const res = NextResponse.json({ authenticated: true }, { status: 200 });
  res.cookies.set(SESSION_COOKIE_NAME, sealed, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    secure: isHttpsRequest(req),
  });
  return res;
}

export async function DELETE(): Promise<NextResponse> {
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
