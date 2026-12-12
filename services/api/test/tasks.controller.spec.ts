import "reflect-metadata";
import { HttpCode, HttpStatus } from "@nestjs/common";
import { METHOD_METADATA, HTTP_CODE_METADATA } from "@nestjs/common/constants";
import { Test } from "@nestjs/testing";
import { describe, expect, it, vi } from "vitest";
import { TasksController } from "../src/tasks/tasks.controller";
import { TasksService } from "../src/tasks/tasks.service";

describe("TasksController", () => {
  it("configures HTTP 202 Accepted on POST /tasks and delegates endpoints", async () => {
    const accepted = {
      taskId: "tsk_1",
      status: "queued" as const,
      statusUrl: "/api/v1/tasks/tsk_1",
      resultUrl: "/api/v1/tasks/tsk_1/result",
      eventsUrl: "/api/v1/tasks/tsk_1/events",
      createdAt: "2026-12-11T14:00:00.000Z",
    };

    const serviceMock = {
      createTask: vi.fn().mockResolvedValue(accepted),
      listTasks: vi.fn().mockResolvedValue([]),
      getQueueStats: vi.fn().mockResolvedValue({
        waiting: 1,
        active: 0,
        delayed: 0,
        completed: 0,
        failed: 0,
      }),
      getTaskStatus: vi.fn().mockResolvedValue({ taskId: "tsk_1", status: "queued" }),
      getTaskResult: vi.fn().mockResolvedValue({ taskId: "tsk_1", ready: false }),
      cancelTask: vi.fn().mockResolvedValue({ taskId: "tsk_1", status: "cancelled" }),
      resumeTask: vi.fn().mockResolvedValue({ taskId: "tsk_1", status: "queued" }),
      approveTask: vi.fn().mockResolvedValue({ taskId: "tsk_1", status: "queued" }),
      rejectTask: vi.fn().mockResolvedValue({ taskId: "tsk_1", status: "failed" }),
    } as unknown as TasksService;

    const moduleRef = await Test.createTestingModule({
      controllers: [TasksController],
      providers: [{ provide: TasksService, useValue: serviceMock }],
    }).compile();

    const controller = moduleRef.get(TasksController);
    const httpCodeMeta = Reflect.getMetadata(HTTP_CODE_METADATA, TasksController.prototype.createTask);
    expect(httpCodeMeta).toBe(HttpStatus.ACCEPTED);

    const methodMeta = Reflect.getMetadata(METHOD_METADATA, TasksController.prototype.createTask);
    expect(methodMeta).toBeDefined();
    expect(HttpCode).toBeDefined();

    const res = await controller.createTask({
      chromeId: "chr_1",
      tabStrategy: "active",
      mode: "actions",
      actions: [{ type: "screenshot" }],
      timeoutMs: 30000,
      maxSteps: 10,
      priority: 5,
      delayMs: 0,
    });
    expect(res.taskId).toBe("tsk_1");

    await expect(controller.getStats()).resolves.toMatchObject({ waiting: 1 });
    await expect(controller.approveTask("tsk_1", { note: "ok" })).resolves.toMatchObject({
      status: "queued",
    });
  });
});
