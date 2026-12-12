import { Controller, Inject, Param, Post } from "@nestjs/common";
import type { VncSessionResponse } from "@ai-browser/contracts";
import { VncTicketService } from "./vnc-ticket.service";

@Controller("chromes")
export class VncController {
  constructor(@Inject(VncTicketService) private readonly vncTicketService: VncTicketService) {}

  @Post(":id/vnc-session")
  createVncSession(@Param("id") id: string): Promise<VncSessionResponse> {
    return this.vncTicketService.issueTicket(id);
  }
}
