import { describe, expect, it } from "vitest";
import { KvdbService } from "../src/kvdb/kvdb.service";
import { TemplatesService } from "../src/templates/templates.service";

describe("TemplatesService", () => {
  it("seeds built-in templates idempotently, supports CRUD, and renders natural/actions variables", async () => {
    const kvdb = new KvdbService(undefined, { driver: "sqlite", url: ":memory:" });
    await kvdb.onModuleInit();

    try {
      const service = new TemplatesService(kvdb);
      await service.seedBuiltins();

      const builtins = await service.listTemplates();
      expect(builtins.length).toBe(5);
      expect(builtins.some((t) => t.id === "tpl_extract_page" && t.builtin)).toBe(true);

      // Modify built-in and re-seed: custom edit must be preserved
      await service.updateTemplate("tpl_extract_page", { description: "Edited description" });
      await service.seedBuiltins();
      expect((await service.getTemplate("tpl_extract_page")).description).toBe("Edited description");

      // Render actions template with variable substitution
      const renderedAction = await service.renderTemplate("tpl_action_snapshot", {
        variables: { url: "https://news.ycombinator.com" },
      });
      expect(renderedAction.mode).toBe("actions");
      expect(renderedAction.actions?.[0]).toMatchObject({
        type: "goto",
        url: "https://news.ycombinator.com",
      });
      expect(renderedAction.unresolvedVariables).toEqual([]);

      // Create & render custom natural template
      const created = await service.createTemplate({
        name: "Check Invoice",
        category: "finance",
        mode: "natural",
        instruction: "Open {{portal}} and download invoice {{invoice_id}}",
        defaultVariables: { portal: "https://billing.example.com" },
        sensitiveActions: ["pay"],
      });
      expect(created.variables).toEqual(["portal", "invoice_id"]);

      const renderedNatural = await service.renderTemplate(created.id, {
        variables: { invoice_id: "INV-2026" },
      });
      expect(renderedNatural.instruction).toBe(
        "Open https://billing.example.com and download invoice INV-2026",
      );
      expect(renderedNatural.sensitiveActions).toEqual(["pay"]);

      await expect(service.deleteTemplate(created.id)).resolves.toEqual({
        deleted: true,
        id: created.id,
      });

      // Switching mode without providing the new mode's required body must fail validation
      const switchTest = await service.createTemplate({
        name: "Switch Mode Test",
        mode: "natural",
        instruction: "Open https://example.com",
      });
      await expect(
        service.updateTemplate(switchTest.id, { mode: "actions" }),
      ).rejects.toMatchObject({ status: 400 });
      const switched = await service.updateTemplate(switchTest.id, {
        mode: "actions",
        actionsJson: JSON.stringify([{ type: "goto", url: "https://example.com" }]),
      });
      expect(switched.mode).toBe("actions");
      expect(switched.instruction).toBeNull();
    } finally {
      await kvdb.onModuleDestroy();
    }
  });
});
