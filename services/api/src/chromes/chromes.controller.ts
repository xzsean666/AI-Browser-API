import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import {
  ChromeWindowRequestSchema,
  CreateChromeSchema,
  CreateTabSchema,
  UpdateChromeSchema,
  type ChromeDownloadFile,
  type ChromeDto,
  type ChromeWindowRequest,
  type ChromeWindowResponse,
  type CreateChromeInput,
  type CreateTabInput,
  type TabDto,
  type UpdateChromeInput,
} from "@ai-browser/contracts";
import type { Response } from "express";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { ChromesService } from "./chromes.service";

@Controller("chromes")
export class ChromesController {
  constructor(@Inject(ChromesService) private readonly chromesService: ChromesService) {}

  @Post()
  createChrome(
    @Body(new ZodValidationPipe(CreateChromeSchema)) body: CreateChromeInput,
  ): Promise<ChromeDto> {
    return this.chromesService.createChrome(body);
  }

  @Get()
  listChromes(): Promise<ChromeDto[]> {
    return this.chromesService.listChromes();
  }

  @Get(":id")
  getChrome(@Param("id") id: string): Promise<ChromeDto> {
    return this.chromesService.getChrome(id);
  }

  @Put(":id")
  updateChrome(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateChromeSchema)) body: UpdateChromeInput,
    @Req() req?: { clientActor?: string },
  ): Promise<ChromeDto> {
    return this.chromesService.updateChrome(id, body, req?.clientActor ?? "admin");
  }

  @Post(":id/start")
  startChrome(@Param("id") id: string): Promise<ChromeDto> {
    return this.chromesService.startChrome(id);
  }

  @Post(":id/stop")
  stopChrome(@Param("id") id: string): Promise<ChromeDto> {
    return this.chromesService.stopChrome(id);
  }

  @Post(":id/restart")
  restartChrome(@Param("id") id: string): Promise<ChromeDto> {
    return this.chromesService.restartChrome(id);
  }

  @Delete(":id")
  deleteChrome(
    @Param("id") id: string,
    @Query("deleteProfile") deleteProfile?: string,
  ): Promise<{ deleted: true; id: string; profilePreserved: boolean }> {
    return this.chromesService.deleteChrome(id, deleteProfile === "true");
  }

  @Post(":id/takeover")
  takeoverChrome(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<ChromeDto> {
    return this.chromesService.takeoverChrome(id, req?.clientActor ?? "admin");
  }

  @Post(":id/release")
  releaseChrome(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<ChromeDto> {
    return this.chromesService.releaseChrome(id, req?.clientActor ?? "admin");
  }

  @Get(":id/tabs")
  listTabs(@Param("id") id: string): Promise<TabDto[]> {
    return this.chromesService.listTabs(id);
  }

  @Post(":id/tabs")
  openTab(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(CreateTabSchema)) body: CreateTabInput,
  ): Promise<TabDto> {
    return this.chromesService.openTab(id, body);
  }

  @Delete(":id/tabs/:tabId")
  closeTab(
    @Param("id") id: string,
    @Param("tabId") tabId: string,
  ): Promise<{ closed: true; tabId: string }> {
    return this.chromesService.closeTab(id, tabId);
  }

  @Post(":id/window")
  setWindowState(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(ChromeWindowRequestSchema)) body: ChromeWindowRequest,
    @Req() req?: { clientActor?: string },
  ): Promise<ChromeWindowResponse> {
    return this.chromesService.setWindowState(
      id,
      body?.action ?? "maximize",
      req?.clientActor ?? "admin",
    );
  }

  @Get(":id/downloads")
  listDownloads(@Param("id") id: string): Promise<ChromeDownloadFile[]> {
    return this.chromesService.listDownloads(id);
  }

  @Get(":id/downloads/:filename")
  async downloadFile(
    @Param("id") id: string,
    @Param("filename") filename: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.chromesService.getDownloadFile(id, filename);
    const safeHeaderName = file.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
    const encodedName = encodeURIComponent(file.filename);
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(file.buffer.length));
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeHeaderName}"; filename*=UTF-8''${encodedName}`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(file.buffer);
  }

  @Delete(":id/downloads/:filename")
  deleteDownloadFile(
    @Param("id") id: string,
    @Param("filename") filename: string,
  ): Promise<{ deleted: true; filename: string }> {
    return this.chromesService.deleteDownloadFile(id, filename);
  }
}
