import { Module } from "@nestjs/common";
import { EngineDispatcherClient } from "./engine-dispatcher.client";
import { EnginesController } from "./engines.controller";
import { EnginesService } from "./engines.service";

@Module({
  controllers: [EnginesController],
  providers: [EngineDispatcherClient, EnginesService],
  exports: [EngineDispatcherClient, EnginesService],
})
export class EnginesModule {}
