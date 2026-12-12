import { Module } from "@nestjs/common";
import { ChromesModule } from "../chromes/chromes.module";
import { EnginesModule } from "../engines/engines.module";
import { ModelsModule } from "../models/models.module";
import { VerifierModule } from "../verifier/verifier.module";
import { ArtifactStorageService } from "./artifact-storage.service";
import { KvdbTaskWorker } from "./kvdb-task.worker";
import { ArtifactsController, AuditLogsController, TasksController } from "./tasks.controller";
import { TasksService } from "./tasks.service";

@Module({
  imports: [ChromesModule, ModelsModule, EnginesModule, VerifierModule],
  controllers: [TasksController, ArtifactsController, AuditLogsController],
  providers: [ArtifactStorageService, TasksService, KvdbTaskWorker],
  exports: [ArtifactStorageService, TasksService, KvdbTaskWorker],
})
export class TasksModule {}
