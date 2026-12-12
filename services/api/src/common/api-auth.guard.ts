import crypto from "node:crypto";
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Optional,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { KvdbRateLimitError, type RateLimiter } from "kvdb-sdk";
import type { ApiConfig } from "../app.module";
import { KvdbService } from "../kvdb/kvdb.service";
import { AppHttpException } from "./http-exception.filter";

export const IS_PUBLIC_KEY = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

function sha256Digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function constantTimeTokenMatch(candidate: string, allowedTokens: readonly string[]): boolean {
  if (!candidate || allowedTokens.length === 0) {
    return false;
  }
  const candidateDigest = sha256Digest(candidate);
  let matched = false;
  for (const token of allowedTokens) {
    const expectedDigest = sha256Digest(token);
    if (crypto.timingSafeEqual(candidateDigest, expectedDigest)) {
      matched = true;
    }
  }
  return matched;
}

export function parseApiTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

@Injectable()
export class ApiAuthGuard implements CanActivate {
  private readonly rateLimiter: RateLimiter | null;
  private readonly tokens: string[];
  private readonly trustProxy: boolean;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Optional() @Inject(Symbol.for("API_CONFIG")) apiConfig?: ApiConfig,
    @Optional() @Inject(KvdbService) kvdb?: KvdbService,
  ) {
    this.tokens = parseApiTokens(apiConfig?.API_TOKENS ?? process.env.API_TOKENS);
    this.trustProxy = (apiConfig?.TRUST_PROXY ?? process.env.TRUST_PROXY) === "true";
    this.rateLimiter = kvdb
      ? kvdb.db.rateLimiter({
          windowMs: 60_000,
          limit: Number(process.env.API_RATE_LIMIT_PER_MIN ?? 240),
        })
      : null;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { clientActor?: string }>();
    const clientIp = this.extractClientKey(request);

    if (this.rateLimiter) {
      const limitResult = await this.rateLimiter.consume(`ip:${clientIp}`, 1);
      if (!limitResult.allowed) {
        throw new KvdbRateLimitError("Rate limit exceeded");
      }
    }

    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new AppHttpException(401, "LOGIN_REQUIRED", "Missing or malformed Bearer token");
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!constantTimeTokenMatch(token, this.tokens)) {
      throw new AppHttpException(401, "PERMISSION_DENIED", "Invalid API token");
    }

    request.clientActor = `tok_${sha256Digest(token).toString("hex").slice(0, 8)}`;
    return true;
  }

  private extractClientKey(request: Request): string {
    if (this.trustProxy) {
      const forwarded = request.headers["x-forwarded-for"];
      if (typeof forwarded === "string" && forwarded.trim().length > 0) {
        return forwarded.split(",")[0]?.trim() ?? "unknown";
      }
    }
    return request.ip || request.socket?.remoteAddress || "unknown";
  }
}
