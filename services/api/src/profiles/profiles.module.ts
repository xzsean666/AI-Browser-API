import { Module } from "@nestjs/common";
import { BrowserManagerClient } from "../browser-manager/browser-manager.client";
import { ModelsModule } from "../models/models.module";
import { ProfilesController } from "./profiles.controller";
import { ProfilesService } from "./profiles.service";

@Module({
  imports: [ModelsModule],
  controllers: [ProfilesController],
  providers: [BrowserManagerClient, ProfilesService],
  exports: [BrowserManagerClient, ProfilesService],
})
export class ProfilesModule {}
