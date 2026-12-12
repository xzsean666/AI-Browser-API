import { Body, Controller, Delete, Get, Inject, Param, Post, Put } from "@nestjs/common";
import {
  CreateModelSchema,
  SetDefaultModelSchema,
  UpdateModelSchema,
  type CreateModelInput,
  type ModelDto,
  type ModelTestResult,
  type SetDefaultModelInput,
  type UpdateModelInput,
} from "@ai-browser/contracts";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { ModelsService } from "./models.service";

@Controller(["models", "ai-keys"])
export class ModelsController {
  constructor(@Inject(ModelsService) private readonly modelsService: ModelsService) {}

  @Get()
  listModels(): Promise<ModelDto[]> {
    return this.modelsService.listModels();
  }

  @Get(":id")
  getModel(@Param("id") id: string): Promise<ModelDto> {
    return this.modelsService.getModelById(id);
  }

  @Post()
  createModel(
    @Body(new ZodValidationPipe(CreateModelSchema)) body: CreateModelInput,
  ): Promise<ModelDto> {
    return this.modelsService.createModel(body);
  }

  @Put("default")
  setDefaultModel(
    @Body(new ZodValidationPipe(SetDefaultModelSchema)) body: SetDefaultModelInput,
  ): Promise<ModelDto> {
    return this.modelsService.setDefaultModel(body.modelId);
  }

  @Put(":id")
  updateModel(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateModelSchema)) body: UpdateModelInput,
  ): Promise<ModelDto> {
    return this.modelsService.updateModel(id, body);
  }

  @Delete(":id")
  deleteModel(@Param("id") id: string): Promise<{ deleted: true; id: string }> {
    return this.modelsService.deleteModel(id);
  }

  @Post(":id/test")
  testModel(@Param("id") id: string): Promise<ModelTestResult> {
    return this.modelsService.testModelConnectivity(id);
  }
}
