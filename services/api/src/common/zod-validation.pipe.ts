import { type ArgumentMetadata, Injectable, type PipeTransform } from "@nestjs/common";
import type { ZodTypeAny } from "zod";
import { AppHttpException } from "./http-exception.filter";

@Injectable()
export class ZodValidationPipe<T extends ZodTypeAny = ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    const parsed = this.schema.safeParse(value);
    if (!parsed.success) {
      throw new AppHttpException(
        400,
        "VALIDATION_ERROR",
        "Request validation failed",
        {
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        false,
      );
    }
    return parsed.data;
  }
}
