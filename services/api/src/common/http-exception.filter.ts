import {
  type ArgumentsHost,
  type ExceptionFilter,
  Catch,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  KvdbConnectionError,
  KvdbError,
  KvdbIdempotencyError,
  KvdbLockError,
  KvdbRateLimitError,
} from "kvdb-sdk";
import { ZodError } from "zod";
import type { ApiErrorDetail, ApiErrorResponse, ErrorCode } from "@ai-browser/contracts";

export class AppHttpException extends HttpException {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;
  readonly retryable?: boolean;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
    retryable?: boolean,
  ) {
    super({ code, message, details, retryable }, statusCode);
    this.code = code;
    this.details = details;
    this.retryable = retryable;
  }
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const { statusCode, error } = this.mapException(exception);

    const payload: ApiErrorResponse = {
      error,
      statusCode,
      timestamp: new Date().toISOString(),
      path: request?.url,
    };

    response.status(statusCode).json(payload);
  }

  mapException(exception: unknown): { statusCode: number; error: ApiErrorDetail } {
    if (exception instanceof AppHttpException) {
      return {
        statusCode: exception.getStatus(),
        error: {
          code: exception.code,
          message: exception.message,
          ...(exception.details ? { details: exception.details } : {}),
          ...(exception.retryable !== undefined ? { retryable: exception.retryable } : {}),
        },
      };
    }

    if (exception instanceof ZodError) {
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: {
            issues: exception.issues.map((i) => ({
              path: i.path.join("."),
              message: i.message,
            })),
          },
          retryable: false,
        },
      };
    }

    if (exception instanceof KvdbRateLimitError) {
      return {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        error: {
          code: "PERMISSION_DENIED",
          message: "Rate limit exceeded. Please retry later.",
          retryable: true,
        },
      };
    }

    if (exception instanceof KvdbIdempotencyError || exception instanceof KvdbLockError) {
      return {
        statusCode: HttpStatus.CONFLICT,
        error: {
          code: "VALIDATION_ERROR",
          message: exception.message,
          retryable: true,
        },
      };
    }

    if (exception instanceof KvdbConnectionError) {
      return {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        error: {
          code: "UNKNOWN_ERROR",
          message: "Database service unavailable",
          retryable: true,
        },
      };
    }

    if (exception instanceof KvdbError) {
      return {
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        error: {
          code: "UNKNOWN_ERROR",
          message: exception.message,
          retryable: false,
        },
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const raw = exception.getResponse();
      if (typeof raw === "object" && raw !== null) {
        const obj = raw as Record<string, unknown>;
        if (typeof obj.code === "string" && typeof obj.message === "string") {
          return {
            statusCode,
            error: {
              code: obj.code as ErrorCode,
              message: obj.message,
              ...(obj.details && typeof obj.details === "object"
                ? { details: obj.details as Record<string, unknown> }
                : {}),
              ...(typeof obj.retryable === "boolean" ? { retryable: obj.retryable } : {}),
            },
          };
        }
        const msg = Array.isArray(obj.message)
          ? obj.message.join("; ")
          : typeof obj.message === "string"
            ? obj.message
            : exception.message;
        return {
          statusCode,
          error: {
            code: this.defaultCodeForStatus(statusCode),
            message: msg,
          },
        };
      }

      return {
        statusCode,
        error: {
          code: this.defaultCodeForStatus(statusCode),
          message: typeof raw === "string" ? raw : exception.message,
        },
      };
    }

    const message =
      exception instanceof Error ? exception.message : "An unexpected error occurred";
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      error: {
        code: "UNKNOWN_ERROR",
        message,
        retryable: false,
      },
    };
  }

  private defaultCodeForStatus(statusCode: number): ErrorCode {
    if (statusCode === HttpStatus.BAD_REQUEST) return "VALIDATION_ERROR";
    if (statusCode === HttpStatus.UNAUTHORIZED) return "LOGIN_REQUIRED";
    if (statusCode === HttpStatus.FORBIDDEN) return "PERMISSION_DENIED";
    if (statusCode === HttpStatus.NOT_FOUND) return "ELEMENT_NOT_FOUND";
    return "UNKNOWN_ERROR";
  }
}
