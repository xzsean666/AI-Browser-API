import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Module,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import {
  CreateScheduledTaskSchema,
  UpdateScheduledTaskSchema,
  type CreateScheduledTaskInput,
  type ScheduledTaskDto,
  type TaskAcceptedResponse,
  type UpdateScheduledTaskInput,
} from "@ai-browser/contracts";
import { ChromesModule } from "../chromes/chromes.module";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { EnginesModule } from "../engines/engines.module";
import { ModelsModule } from "../models/models.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { TasksModule } from "../tasks/tasks.module";
import { SchedulesService } from "./schedules.service";

@Controller("schedules")
export class SchedulesController {
  constructor(@Inject(SchedulesService) private readonly schedulesService: SchedulesService) {}

  @Get()
  listSchedules(): Promise<ScheduledTaskDto[]> {
    return this.schedulesService.listSchedules();
  }

  @Get(":id")
  getSchedule(@Param("id") id: string): Promise<ScheduledTaskDto> {
    return this.schedulesService.getSchedule(id);
  }

  @Post()
  createSchedule(
    @Body(new ZodValidationPipe(CreateScheduledTaskSchema)) body: CreateScheduledTaskInput,
    @Req() req?: { clientActor?: string },
  ): Promise<ScheduledTaskDto> {
    return this.schedulesService.createSchedule(body, req?.clientActor ?? "admin");
  }

  @Put(":id")
  updateSchedule(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateScheduledTaskSchema)) body: UpdateScheduledTaskInput,
    @Req() req?: { clientActor?: string },
  ): Promise<ScheduledTaskDto> {
    return this.schedulesService.updateSchedule(id, body, req?.clientActor ?? "admin");
  }

  @Delete(":id")
  deleteSchedule(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<{ deleted: true; id: string }> {
    return this.schedulesService.deleteSchedule(id, req?.clientActor ?? "admin");
  }

  @Post(":id/run")
  @HttpCode(HttpStatus.ACCEPTED)
  async runScheduleNow(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<TaskAcceptedResponse> {
    const result = await this.schedulesService.triggerSchedule(id, {
      manual: true,
      actor: req?.clientActor ?? "admin",
    });
    return result.task!;
  }
}

@Module({
  imports: [ProfilesModule, ChromesModule, ModelsModule, EnginesModule, TasksModule],
  controllers: [SchedulesController],
  providers: [SchedulesService],
  exports: [SchedulesService],
})
export class SchedulesModule {}
