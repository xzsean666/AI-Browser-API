import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  Sse,
} from "@nestjs/common";
import {
  CleanupTasksSchema,
  CreateTaskSchema,
  TaskDecisionRequestSchema,
  type AuditLogDto,
  type CleanupTasksInput,
  type CleanupTasksResponse,
  type CreateTaskInput,
  type TaskAcceptedResponse,
  type TaskDecisionRequest,
  type TaskEventDto,
  type TaskQueueStats,
  type TaskStatusDto,
  type UnifiedTaskResult,
} from "@ai-browser/contracts";
import type { Response } from "express";
import type { Observable } from "rxjs";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { ArtifactStorageService } from "./artifact-storage.service";
import { TasksService, type TaskSseMessage } from "./tasks.service";

@Controller("tasks")
export class TasksController {
  constructor(@Inject(TasksService) private readonly tasksService: TasksService) {}

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  createTask(
    @Body(new ZodValidationPipe(CreateTaskSchema)) body: CreateTaskInput,
  ): Promise<TaskAcceptedResponse> {
    return this.tasksService.createTask(body);
  }

  @Get()
  listTasks(
    @Query("status") status?: string,
    @Query("chromeId") chromeId?: string,
    @Query("limit") limit?: string,
  ): Promise<TaskStatusDto[]> {
    const parsedLimit = limit !== undefined && limit.trim() !== "" ? Number(limit) : undefined;
    return this.tasksService.listTasks({
      status,
      chromeId,
      limit: parsedLimit,
    });
  }

  @Get("stats")
  getStats(): Promise<TaskQueueStats> {
    return this.tasksService.getQueueStats();
  }

  @Post("cleanup")
  cleanupTasks(
    @Body(new ZodValidationPipe(CleanupTasksSchema)) body: CleanupTasksInput,
    @Req() req?: { clientActor?: string },
  ): Promise<CleanupTasksResponse> {
    return this.tasksService.cleanupTasks(body.olderThanDays ?? 7, req?.clientActor ?? "admin");
  }

  @Get(":id")
  getTaskStatus(@Param("id") id: string): Promise<TaskStatusDto> {
    return this.tasksService.getTaskStatus(id);
  }

  @Get(":id/result")
  getTaskResult(@Param("id") id: string): Promise<UnifiedTaskResult> {
    return this.tasksService.getTaskResult(id);
  }

  @Get(":id/history")
  getTaskHistory(@Param("id") id: string): Promise<TaskEventDto[]> {
    return this.tasksService.getTaskHistory(id);
  }

  @Sse(":id/events")
  streamEvents(@Param("id") id: string): Observable<TaskSseMessage> {
    return this.tasksService.streamTaskEvents(id);
  }

  @Post(":id/cancel")
  cancelTask(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<TaskStatusDto> {
    return this.tasksService.cancelTask(id, req?.clientActor ?? "admin");
  }

  @Post(":id/resume")
  resumeTask(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(TaskDecisionRequestSchema)) body: TaskDecisionRequest,
  ): Promise<TaskStatusDto> {
    return this.tasksService.resumeTask(id, body);
  }

  @Post(":id/approve")
  approveTask(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(TaskDecisionRequestSchema)) body: TaskDecisionRequest,
    @Req() req?: { clientActor?: string },
  ): Promise<TaskStatusDto> {
    return this.tasksService.approveTask(id, body, req?.clientActor ?? "admin");
  }

  @Post(":id/reject")
  rejectTask(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(TaskDecisionRequestSchema)) body: TaskDecisionRequest,
    @Req() req?: { clientActor?: string },
  ): Promise<TaskStatusDto> {
    return this.tasksService.rejectTask(id, body, req?.clientActor ?? "admin");
  }

  @Post(":id/retry")
  @HttpCode(HttpStatus.ACCEPTED)
  retryTask(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<TaskAcceptedResponse> {
    return this.tasksService.retryTask(id, req?.clientActor ?? "admin");
  }

  @Delete(":id")
  deleteTask(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<{ deleted: true; taskId: string }> {
    return this.tasksService.deleteTask(id, req?.clientActor ?? "admin");
  }
}

@Controller("audit-logs")
export class AuditLogsController {
  constructor(@Inject(TasksService) private readonly tasksService: TasksService) {}

  @Get()
  listAuditLogs(
    @Query("action") action?: string,
    @Query("targetId") targetId?: string,
    @Query("limit") limit?: string,
  ): Promise<AuditLogDto[]> {
    const parsedLimit = limit !== undefined && limit.trim() !== "" ? Number(limit) : undefined;
    return this.tasksService.listAuditLogs({
      action: action?.trim() || undefined,
      targetId: targetId?.trim() || undefined,
      limit: parsedLimit,
    });
  }
}

@Controller("artifacts")
export class ArtifactsController {
  constructor(
    @Optional() @Inject(ArtifactStorageService) private readonly artifactsService?: ArtifactStorageService,
  ) {}

  @Get(":id")
  async downloadArtifact(@Param("id") id: string, @Res() res: Response): Promise<void> {
    if (!this.artifactsService) {
      res.status(503).json({ error: { code: "UNKNOWN_ERROR", message: "Artifact service unavailable" } });
      return;
    }
    const { meta, buffer } = await this.artifactsService.getArtifact(id);
    const safeFilename = meta.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    res.setHeader("Content-Type", meta.mimeType);
    res.setHeader("Content-Length", String(buffer.length));
    res.setHeader("Content-Disposition", `inline; filename="${safeFilename}"`);
    res.send(buffer);
  }
}
