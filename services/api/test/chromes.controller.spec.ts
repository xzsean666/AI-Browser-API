import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { describe, expect, it, vi } from "vitest";
import { ChromesController } from "../src/chromes/chromes.controller";
import { ChromesService } from "../src/chromes/chromes.service";

describe("ChromesController", () => {
  it("routes takeover, release, delete, and tab actions to ChromesService", async () => {
    const serviceMock = {
      createChrome: vi.fn().mockResolvedValue({ id: "chr_1" }),
      listChromes: vi.fn().mockResolvedValue([]),
      getChrome: vi.fn().mockResolvedValue({ id: "chr_1" }),
      startChrome: vi.fn().mockResolvedValue({ id: "chr_1", status: "running" }),
      stopChrome: vi.fn().mockResolvedValue({ id: "chr_1", status: "stopped" }),
      restartChrome: vi.fn().mockResolvedValue({ id: "chr_1", status: "running" }),
      deleteChrome: vi.fn().mockResolvedValue({ deleted: true, id: "chr_1", profilePreserved: true }),
      takeoverChrome: vi.fn().mockResolvedValue({ id: "chr_1", controlMode: "human_takeover" }),
      releaseChrome: vi.fn().mockResolvedValue({ id: "chr_1", controlMode: "idle" }),
      listTabs: vi.fn().mockResolvedValue([]),
      openTab: vi.fn().mockResolvedValue({ id: "T1", targetId: "T1" }),
      closeTab: vi.fn().mockResolvedValue({ closed: true, tabId: "T1" }),
      listDownloads: vi.fn().mockResolvedValue([]),
      getDownloadFile: vi.fn().mockResolvedValue({ filename: "a.txt", buffer: Buffer.from("ok") }),
      deleteDownloadFile: vi.fn().mockResolvedValue({ deleted: true, filename: "a.txt" }),
    } as unknown as ChromesService;

    const moduleRef = await Test.createTestingModule({
      controllers: [ChromesController],
      providers: [{ provide: ChromesService, useValue: serviceMock }],
    }).compile();

    const controller = moduleRef.get(ChromesController);
    await expect(controller.takeoverChrome("chr_1")).resolves.toMatchObject({
      controlMode: "human_takeover",
    });
    await expect(controller.releaseChrome("chr_1")).resolves.toMatchObject({
      controlMode: "idle",
    });
    await controller.deleteChrome("chr_1", undefined);
    expect(serviceMock.deleteChrome).toHaveBeenCalledWith("chr_1", false);
    await expect(controller.listDownloads("chr_1")).resolves.toEqual([]);
    await expect(controller.deleteDownloadFile("chr_1", "a.txt")).resolves.toEqual({
      deleted: true,
      filename: "a.txt",
    });
  });
});
