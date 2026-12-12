import { Module } from "@nestjs/common";
import { ModelsModule } from "../models/models.module";
import { ResultAnalyzerService } from "./result-analyzer.service";

@Module({
  imports: [ModelsModule],
  providers: [ResultAnalyzerService],
  exports: [ResultAnalyzerService],
})
export class VerifierModule {}
