import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Req } from "@nestjs/common";
import {
  CreateProxySchema,
  UpdateProxySchema,
  type CreateProxyInput,
  type ProxyDto,
  type ProxyTestResult,
  type UpdateProxyInput,
} from "@ai-browser/contracts";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { ProxiesService } from "./proxies.service";

@Controller("proxies")
export class ProxiesController {
  constructor(@Inject(ProxiesService) private readonly proxiesService: ProxiesService) {}

  @Post()
  createProxy(
    @Body(new ZodValidationPipe(CreateProxySchema)) body: CreateProxyInput,
    @Req() req?: { clientActor?: string },
  ): Promise<ProxyDto> {
    return this.proxiesService.createProxy(body, req?.clientActor ?? "admin");
  }

  @Get()
  listProxies(): Promise<ProxyDto[]> {
    return this.proxiesService.listProxies();
  }

  @Get(":id")
  getProxy(@Param("id") id: string): Promise<ProxyDto> {
    return this.proxiesService.getProxy(id);
  }

  @Put(":id")
  updateProxy(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateProxySchema)) body: UpdateProxyInput,
    @Req() req?: { clientActor?: string },
  ): Promise<ProxyDto> {
    return this.proxiesService.updateProxy(id, body, req?.clientActor ?? "admin");
  }

  @Delete(":id")
  deleteProxy(
    @Param("id") id: string,
    @Req() req?: { clientActor?: string },
  ): Promise<{ deleted: true; id: string }> {
    return this.proxiesService.deleteProxy(id, req?.clientActor ?? "admin");
  }

  @Post(":id/test")
  testProxy(@Param("id") id: string): Promise<ProxyTestResult> {
    return this.proxiesService.testProxy(id);
  }
}
