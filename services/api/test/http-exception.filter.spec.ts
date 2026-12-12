import { type ArgumentsHost, BadRequestException } from "@nestjs/common";
import { KvdbRateLimitError } from "kvdb-sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppHttpException, GlobalExceptionFilter } from "../src/common/http-exception.filter";
import { ZodValidationPipe } from "../src/common/zod-validation.pipe";

function createMockHost(): {
  host: ArgumentsHost;
  statusCode: number;
  body: Record<string, unknown>;
} {
  const result = {
    statusCode: 0,
    body: {} as Record<string, unknown>,
  };

  const response = {
    status(code: number) {
      result.statusCode = code;
      return response;
    },
    json(payload: Record<string, unknown>) {
      result.body = payload;
      return response;
    },
  };

  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => ({ url: "/api/v1/test" }),
    }),
  } as unknown as ArgumentsHost;

  return { host, get statusCode() { return result.statusCode; }, get body() { return result.body; } };
}

describe("GlobalExceptionFilter & ZodValidationPipe", () => {
  it("formats ZodValidationPipe errors with VALIDATION_ERROR and 400 status", () => {
    const pipe = new ZodValidationPipe(z.object({ name: z.string().min(3) }));
    expect(pipe.transform({ name: "abc" }, { type: "body" })).toEqual({ name: "abc" });

    let caught: unknown;
    try {
      pipe.transform({ name: "a" }, { type: "body" });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AppHttpException);

    const filter = new GlobalExceptionFilter();
    const mock = createMockHost();
    filter.catch(caught, mock.host);

    expect(mock.statusCode).toBe(400);
    expect((mock.body.error as { code: string }).code).toBe("VALIDATION_ERROR");
  });

  it("maps KvdbRateLimitError to 429 and HttpException to unified payload", () => {
    const filter = new GlobalExceptionFilter();

    const rateMock = createMockHost();
    filter.catch(new KvdbRateLimitError("Too many requests"), rateMock.host);
    expect(rateMock.statusCode).toBe(429);
    expect((rateMock.body.error as { retryable: boolean }).retryable).toBe(true);

    const badMock = createMockHost();
    filter.catch(new BadRequestException("Bad payload"), badMock.host);
    expect(badMock.statusCode).toBe(400);
    expect((badMock.body.error as { code: string; message: string }).code).toBe("VALIDATION_ERROR");
  });
});
