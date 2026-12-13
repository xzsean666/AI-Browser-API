import crypto from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  ActionListSchema,
  PromptTemplateDtoSchema,
  RenderedPromptTemplateSchema,
  extractTemplateVariables,
  renderActionTemplates,
  renderPromptTemplate,
  type ActionDSL,
  type CreatePromptTemplateInput,
  type EngineMode,
  type PromptTemplateDto,
  type RenderPromptTemplateInput,
  type RenderedPromptTemplate,
  type UpdatePromptTemplateInput,
} from "@ai-browser/contracts";
import { AppHttpException } from "../common/http-exception.filter";
import { KvdbService } from "../kvdb/kvdb.service";
import type { PromptTemplateRecordKeys, PromptTemplateRecordValue } from "../kvdb/schemas";

const BUILTIN_TEMPLATES: ReadonlyArray<CreatePromptTemplateInput & { id: string }> = [
  {
    id: "tpl_extract_page",
    name: "Extract Structured Page Summary",
    category: "extraction",
    description: "Extract key structured information from the active page or target URL.",
    mode: "natural",
    instruction:
      "Inspect {{target_url}} and extract: {{goal}}. Return concise JSON with the key fields.",
    defaultVariables: { target_url: "the current page", goal: "main title, status, and key metrics" },
    sensitiveActions: [],
    verificationMode: "hybrid",
  },
  {
    id: "tpl_check_login",
    name: "Login & Session Health Check",
    category: "auth",
    description: "Verify account login status on a site and pause for human login if expired.",
    mode: "natural",
    instruction:
      "Open {{site_url}} and check if the account is currently logged in. If a login wall, expired session, or CAPTCHA appears, pause immediately and report the status.",
    defaultVariables: { site_url: "https://example.com" },
    sensitiveActions: [],
    verificationMode: "rule",
  },
  {
    id: "tpl_fill_form",
    name: "Smart Form Fill (Approve Before Submit)",
    category: "workflow",
    description: "Fill form fields and pause before final submission for human confirmation.",
    mode: "natural",
    instruction:
      "Open {{form_url}}, fill in the form using these details: {{fields_summary}}. Stop right before clicking submit so the operator can review and approve.",
    defaultVariables: { form_url: "https://example.com/form", fields_summary: "name and email" },
    sensitiveActions: ["submit", "confirm", "pay", "delete"],
    verificationMode: "hybrid",
  },
  {
    id: "tpl_table_scrape",
    name: "Table / List Capture",
    category: "extraction",
    description: "Capture rows from the primary table or list on the current page as JSON.",
    mode: "natural",
    instruction:
      "From the current page, extract up to {{limit}} rows from the main table/list including {{columns}} and return a JSON array.",
    defaultVariables: { limit: "20", columns: "all visible columns" },
    sensitiveActions: [],
    verificationMode: "rule",
  },
  {
    id: "tpl_action_snapshot",
    name: "Deterministic Page Snapshot & Screenshot",
    category: "actions",
    description: "Zero-LLM deterministic navigation, text snapshot, and screenshot via Playwright.",
    mode: "actions",
    actionsJson: JSON.stringify(
      [
        { type: "goto", url: "{{url}}", waitUntil: "load" },
        { type: "snapshot", includeText: true },
        { type: "screenshot", fullPage: false },
      ],
      null,
      2,
    ),
    defaultVariables: { url: "https://example.com" },
    sensitiveActions: [],
    verificationMode: "rule",
  },
];

@Injectable()
export class TemplatesService implements OnModuleInit {
  constructor(@Inject(KvdbService) private readonly kvdb: KvdbService) {}

  async onModuleInit(): Promise<void> {
    await this.seedBuiltins();
  }

  async seedBuiltins(): Promise<void> {
    const now = new Date().toISOString();
    const baseMs = Date.now();
    for (let i = 0; i < BUILTIN_TEMPLATES.length; i++) {
      const seed = BUILTIN_TEMPLATES[i]!;
      const existing = await this.kvdb.promptTemplates.get(seed.id);
      if (existing) continue;

      const rec: PromptTemplateRecordValue = {
        id: seed.id,
        name: seed.name,
        category: seed.category ?? "general",
        description: seed.description ?? null,
        mode: seed.mode,
        instruction: seed.instruction ?? null,
        actionsJson: seed.actionsJson ?? null,
        defaultVariables: seed.defaultVariables ?? {},
        sensitiveActions: seed.sensitiveActions ?? [],
        verificationMode: seed.verificationMode ?? null,
        builtin: true,
        createdAt: now,
        updatedAt: now,
      };
      const keys: PromptTemplateRecordKeys = {
        name: rec.name,
        category: rec.category,
        mode: rec.mode,
        builtin: true,
        createdAtMs: baseMs + i,
      };
      await this.kvdb.promptTemplates.set(rec.id, rec, { keys });
    }
  }

  private parseActionsJsonTemplate(rawJson: string): unknown[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch (err) {
      throw new AppHttpException(
        400,
        "VALIDATION_ERROR",
        `Invalid actionsJson JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new AppHttpException(400, "VALIDATION_ERROR", "actionsJson must be a non-empty JSON array");
    }
    return parsed;
  }

  toDto(rec: PromptTemplateRecordValue): PromptTemplateDto {
    const variables = extractTemplateVariables([rec.instruction, rec.actionsJson]);
    return PromptTemplateDtoSchema.parse({
      ...rec,
      variables,
    });
  }

  async listTemplates(filters: { mode?: EngineMode; category?: string } = {}): Promise<PromptTemplateDto[]> {
    const where: Record<string, unknown> = {};
    if (filters.mode) where.mode = filters.mode;
    if (filters.category) where.category = filters.category;

    const records = await this.kvdb.promptTemplates.findRecords({
      ...(Object.keys(where).length > 0 ? { where } : {}),
      sort: [{ path: "createdAtMs", direction: "asc" }],
    });
    return records.map((r) => this.toDto(r.value));
  }

  async getTemplate(id: string): Promise<PromptTemplateDto> {
    const rec = await this.kvdb.promptTemplates.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Template '${id}' not found`);
    }
    return this.toDto(rec);
  }

  async createTemplate(input: CreatePromptTemplateInput): Promise<PromptTemplateDto> {
    const id = input.id ?? `tpl_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    if (await this.kvdb.promptTemplates.get(id)) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Template '${id}' already exists`);
    }
    if (await this.kvdb.promptTemplates.getBy("name", input.name)) {
      throw new AppHttpException(409, "VALIDATION_ERROR", `Template name '${input.name}' already exists`);
    }
    if (input.mode === "actions" && input.actionsJson) {
      this.parseActionsJsonTemplate(input.actionsJson);
    }

    const now = new Date().toISOString();
    const rec: PromptTemplateRecordValue = {
      id,
      name: input.name,
      category: input.category ?? "general",
      description: input.description ?? null,
      mode: input.mode,
      instruction: input.mode === "natural" ? (input.instruction ?? "") : null,
      actionsJson: input.mode === "actions" ? (input.actionsJson ?? null) : null,
      defaultVariables: input.defaultVariables ?? {},
      sensitiveActions: input.sensitiveActions ?? [],
      verificationMode: input.verificationMode ?? null,
      builtin: false,
      createdAt: now,
      updatedAt: now,
    };

    await this.kvdb.promptTemplates.set(id, rec, {
      keys: {
        name: rec.name,
        category: rec.category,
        mode: rec.mode,
        builtin: rec.builtin,
        createdAtMs: Date.now(),
      },
    });
    return this.toDto(rec);
  }

  async updateTemplate(id: string, input: UpdatePromptTemplateInput): Promise<PromptTemplateDto> {
    const current = await this.kvdb.promptTemplates.getRecord(id);
    if (!current) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Template '${id}' not found`);
    }

    const existing = current.value;
    if (input.name && input.name !== existing.name) {
      const collision = await this.kvdb.promptTemplates.getBy("name", input.name);
      if (collision && String(collision.key) !== id) {
        throw new AppHttpException(409, "VALIDATION_ERROR", `Template name '${input.name}' already exists`);
      }
    }

    const nextMode = input.mode ?? existing.mode;
    const nextInstruction =
      input.instruction !== undefined ? input.instruction : existing.instruction;
    const nextActionsJson = input.actionsJson !== undefined ? input.actionsJson : existing.actionsJson;
    if (nextMode === "natural" && (!nextInstruction || nextInstruction.trim().length === 0)) {
      throw new AppHttpException(
        400,
        "VALIDATION_ERROR",
        "instruction is required when template mode is 'natural'",
      );
    }
    if (nextMode === "actions") {
      if (!nextActionsJson || nextActionsJson.trim().length === 0) {
        throw new AppHttpException(
          400,
          "VALIDATION_ERROR",
          "actionsJson is required when template mode is 'actions'",
        );
      }
      this.parseActionsJsonTemplate(nextActionsJson);
    }

    const updated: PromptTemplateRecordValue = {
      ...existing,
      name: input.name ?? existing.name,
      category: input.category ?? existing.category,
      description: input.description !== undefined ? input.description : existing.description,
      mode: nextMode,
      instruction: nextMode === "natural" ? (nextInstruction ?? "") : null,
      actionsJson: nextMode === "actions" ? (nextActionsJson ?? null) : null,
      defaultVariables: input.defaultVariables ?? existing.defaultVariables,
      sensitiveActions: input.sensitiveActions ?? existing.sensitiveActions,
      verificationMode:
        input.verificationMode !== undefined ? input.verificationMode : existing.verificationMode,
      updatedAt: new Date().toISOString(),
    };

    await this.kvdb.promptTemplates.set(id, updated, {
      keys: {
        name: updated.name,
        category: updated.category,
        mode: updated.mode,
        builtin: updated.builtin,
        createdAtMs: Number(current.columns.createdAtMs ?? Date.now()),
      },
    });
    return this.toDto(updated);
  }

  async deleteTemplate(id: string): Promise<{ deleted: true; id: string }> {
    const deleted = await this.kvdb.promptTemplates.delete(id);
    if (!deleted) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Template '${id}' not found`);
    }
    return { deleted: true, id };
  }

  async renderTemplate(
    id: string,
    input: RenderPromptTemplateInput = {},
  ): Promise<RenderedPromptTemplate> {
    const rec = await this.kvdb.promptTemplates.get(id);
    if (!rec) {
      throw new AppHttpException(404, "ELEMENT_NOT_FOUND", `Template '${id}' not found`);
    }

    const vars = input.variables ?? {};
    const defaults = rec.defaultVariables ?? {};

    let instruction: string | null = null;
    let actions: ActionDSL[] | null = null;

    if (rec.mode === "natural") {
      instruction = renderPromptTemplate(rec.instruction ?? "", vars, defaults);
    } else if (rec.actionsJson) {
      const rawActions = this.parseActionsJsonTemplate(rec.actionsJson) as ActionDSL[];
      const substituted = renderActionTemplates(rawActions, vars, defaults);
      const validated = ActionListSchema.safeParse(substituted);
      if (!validated.success) {
        throw new AppHttpException(
          400,
          "VALIDATION_ERROR",
          `Rendered template actions invalid: ${validated.error.issues[0]?.message ?? "invalid action"}`,
        );
      }
      actions = validated.data;
    }

    const unresolvedVariables = extractTemplateVariables([
      instruction,
      actions ? JSON.stringify(actions) : null,
    ]);

    return RenderedPromptTemplateSchema.parse({
      templateId: rec.id,
      mode: rec.mode,
      instruction,
      actions,
      unresolvedVariables,
      sensitiveActions: rec.sensitiveActions ?? [],
      verificationMode: rec.verificationMode ?? null,
    });
  }
}
