import { Body, Controller, Get, Inject, Param, Put } from "@nestjs/common";
import {
  SetDefaultEngineSchema,
  type EngineDto,
  type SetDefaultEngineInput,
} from "@ai-browser/contracts";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { EnginesService } from "./engines.service";

@Controller("engines")
export class EnginesController {
  constructor(@Inject(EnginesService) private readonly enginesService: EnginesService) {}

  @Get()
  listEngines(): Promise<EngineDto[]> {
    return this.enginesService.listEngines();
  }

  @Put("default")
  setDefaultEngine(
    @Body(new ZodValidationPipe(SetDefaultEngineSchema)) body: SetDefaultEngineInput,
  ): Promise<EngineDto> {
    return this.enginesService.setDefaultEngine(body.engineId, body.mode);
  }

  @Get(":id")
  getEngine(@Param("id") id: string): Promise<EngineDto> {
    return this.enginesService.getEngineById(id);
  }
}
