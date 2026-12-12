import { Module } from "@nestjs/common";
import { ProfilesModule } from "../profiles/profiles.module";
import { ChromesController } from "./chromes.controller";
import { ChromesService } from "./chromes.service";

@Module({
  imports: [ProfilesModule],
  controllers: [ChromesController],
  providers: [ChromesService],
  exports: [ChromesService],
})
export class ChromesModule {}
