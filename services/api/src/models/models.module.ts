import { Module } from "@nestjs/common";
import { CryptoService } from "../common/crypto.service";
import { ModelClientService } from "./model-client.service";
import { ModelsController } from "./models.controller";
import { ModelsService } from "./models.service";

@Module({
  controllers: [ModelsController],
  providers: [CryptoService, ModelClientService, ModelsService],
  exports: [CryptoService, ModelClientService, ModelsService],
})
export class ModelsModule {}
