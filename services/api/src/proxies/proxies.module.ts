import { Module } from "@nestjs/common";
import { ModelsModule } from "../models/models.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { ProxiesController } from "./proxies.controller";
import { ProxiesService } from "./proxies.service";

@Module({
  imports: [ModelsModule, ProfilesModule],
  controllers: [ProxiesController],
  providers: [ProxiesService],
  exports: [ProxiesService],
})
export class ProxiesModule {}
