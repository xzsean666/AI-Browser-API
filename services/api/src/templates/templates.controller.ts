import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Module,
  Param,
  Post,
  Put,
  Query,
} from "@nestjs/common";
import {
  CreatePromptTemplateSchema,
  EngineModeSchema,
  RenderPromptTemplateSchema,
  UpdatePromptTemplateSchema,
  type CreatePromptTemplateInput,
  type PromptTemplateDto,
  type RenderPromptTemplateInput,
  type RenderedPromptTemplate,
  type UpdatePromptTemplateInput,
} from "@ai-browser/contracts";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { TemplatesService } from "./templates.service";

@Controller("templates")
export class TemplatesController {
  constructor(@Inject(TemplatesService) private readonly templatesService: TemplatesService) {}

  @Get()
  listTemplates(
    @Query("mode") mode?: string,
    @Query("category") category?: string,
  ): Promise<PromptTemplateDto[]> {
    const parsedMode = mode ? EngineModeSchema.parse(mode) : undefined;
    return this.templatesService.listTemplates({
      mode: parsedMode,
      category: category?.trim() || undefined,
    });
  }

  @Get(":id")
  getTemplate(@Param("id") id: string): Promise<PromptTemplateDto> {
    return this.templatesService.getTemplate(id);
  }

  @Post()
  createTemplate(
    @Body(new ZodValidationPipe(CreatePromptTemplateSchema)) body: CreatePromptTemplateInput,
  ): Promise<PromptTemplateDto> {
    return this.templatesService.createTemplate(body);
  }

  @Put(":id")
  updateTemplate(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdatePromptTemplateSchema)) body: UpdatePromptTemplateInput,
  ): Promise<PromptTemplateDto> {
    return this.templatesService.updateTemplate(id, body);
  }

  @Delete(":id")
  deleteTemplate(@Param("id") id: string): Promise<{ deleted: true; id: string }> {
    return this.templatesService.deleteTemplate(id);
  }

  @Post(":id/render")
  renderTemplate(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(RenderPromptTemplateSchema)) body: RenderPromptTemplateInput,
  ): Promise<RenderedPromptTemplate> {
    return this.templatesService.renderTemplate(id, body);
  }
}

@Module({
  controllers: [TemplatesController],
  providers: [TemplatesService],
  exports: [TemplatesService],
})
export class TemplatesModule {}
