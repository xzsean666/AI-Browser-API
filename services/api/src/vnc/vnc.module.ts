import { Module } from "@nestjs/common";
import { ChromesModule } from "../chromes/chromes.module";
import { VncController } from "./vnc.controller";
import { VncProxyGateway } from "./vnc-proxy.gateway";
import { VncTicketService } from "./vnc-ticket.service";

@Module({
  imports: [ChromesModule],
  controllers: [VncController],
  providers: [VncTicketService, VncProxyGateway],
  exports: [VncTicketService, VncProxyGateway],
})
export class VncModule {}
