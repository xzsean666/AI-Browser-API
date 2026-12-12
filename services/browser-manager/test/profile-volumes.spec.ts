import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManagedDockerClient, ManagerError, type DockerLike } from "../src/docker-client";
import {
  ProfileVolumeManager,
  downloadsRelativeStoragePath,
  profileRelativeStoragePath,
  profileVolumeName,
  validateBrowserType,
  validateProfileId,
} from "../src/profile-volumes";

describe("ProfileVolumeManager", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.promises.rm(dir, { recursive: true, force: true });
    }
  });

  it("validates profileId and browserType format and blocks unsafe identifiers", () => {
    expect(validateProfileId("prof_01-dev")).toBe("prof_01-dev");
    expect(validateBrowserType("chrome")).toBe("chrome");
    expect(validateBrowserType("firefox")).toBe("firefox");
    expect(profileVolumeName("prof_01-dev")).toBe("ai-browser-profile-prof_01-dev");
    expect(profileRelativeStoragePath("prof_01-dev")).toBe("./data/browsers/chrome/profiles/prof_01-dev");
    expect(profileRelativeStoragePath("prof_01-dev", "firefox")).toBe(
      "./data/browsers/firefox/profiles/prof_01-dev",
    );
    expect(downloadsRelativeStoragePath("chr_01", "chrome")).toBe(
      "./data/browsers/chrome/downloads/chr_01",
    );
    expect(() => validateProfileId("../etc")).toThrowError(ManagerError);
    expect(() => validateProfileId("bad/slash")).toThrowError(ManagerError);
    expect(() => validateProfileId("x")).toThrowError(ManagerError);
    expect(() => validateBrowserType("../firefox")).toThrowError(ManagerError);
    expect(() => validateBrowserType("Chrome")).toThrowError(ManagerError);
  });

  it("creates host directories under ./data/browsers/<browserType>, auto-detects hostDataDir, and blocks deletion when referenced", async () => {
    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "bm-prof-test-"));
    tempDirs.push(tmpRoot);
    const dataDir = path.join(tmpRoot, "data");
    const hostDataDir = "/host/project/data";

    const listContainers = vi.fn().mockResolvedValue([
      {
        Id: "c1",
        Names: ["/ai-browser-chrome-chr1"],
        State: "exited",
        Status: "Exited",
        Labels: {
          "ai-browser.managed": "true",
          "ai-browser.profileId": "prof_01",
          "ai-browser.browserType": "chrome",
        },
        Mounts: [
          {
            Type: "bind",
            Source: `${hostDataDir}/browsers/chrome/profiles/prof_01`,
            Destination: "/data/profile",
          },
        ],
      },
    ]);

    const dockerClient = new ManagedDockerClient({
      ping: vi.fn(),
      listContainers,
      listVolumes: vi.fn(),
      createContainer: vi.fn(),
      getContainer: vi.fn().mockReturnValue({
        inspect: vi.fn().mockResolvedValue({
          Id: "self",
          Name: "/browser-manager",
          State: { Running: true, Status: "running" },
          Config: { Labels: {} },
          Mounts: [{ Type: "bind", Source: hostDataDir, Destination: "/app/data" }],
        }),
      }),
      createVolume: vi.fn(),
      getVolume: vi.fn().mockReturnValue({
        inspect: vi.fn().mockRejectedValue(Object.assign(new Error("Not found"), { statusCode: 404 })),
        remove: vi.fn(),
      }),
    } as unknown as DockerLike);

    const mgr = new ProfileVolumeManager(dockerClient, { dataDir });

    const ensured = await mgr.ensureProfileVolume("prof_01", "chrome");
    expect(ensured.storagePath).toBe("./data/browsers/chrome/profiles/prof_01");
    expect(ensured.hostPath).toBe(`${hostDataDir}/browsers/chrome/profiles/prof_01`);
    expect(fs.existsSync(ensured.containerPath)).toBe(true);

    const ensuredFf = await mgr.ensureProfileVolume("prof_ff", "firefox");
    expect(ensuredFf.storagePath).toBe("./data/browsers/firefox/profiles/prof_ff");
    expect(ensuredFf.hostPath).toBe(`${hostDataDir}/browsers/firefox/profiles/prof_ff`);
    expect(fs.existsSync(ensuredFf.containerPath)).toBe(true);

    await expect(mgr.deleteProfileVolume("prof_01", "chrome")).rejects.toThrowError(
      /referenced by container/,
    );
    expect(fs.existsSync(ensured.containerPath)).toBe(true);

    listContainers.mockResolvedValueOnce([]);
    const res = await mgr.deleteProfileVolume("prof_01", "chrome");
    expect(res.deleted).toBe(true);
    expect(res.storagePath).toBe("./data/browsers/chrome/profiles/prof_01");
    expect(fs.existsSync(ensured.containerPath)).toBe(false);
    // Other browser type profile remains untouched
    expect(fs.existsSync(ensuredFf.containerPath)).toBe(true);
  });

  it("lists, reads, and deletes regular download files while blocking path traversal and symlinks", async () => {
    const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "bm-dl-test-"));
    tempDirs.push(tmpRoot);
    const dataDir = path.join(tmpRoot, "data");

    const dockerClient = new ManagedDockerClient({
      ping: vi.fn(),
      listContainers: vi.fn().mockResolvedValue([]),
      listVolumes: vi.fn(),
      createContainer: vi.fn(),
      getContainer: vi.fn(),
      createVolume: vi.fn(),
      getVolume: vi.fn(),
    } as unknown as DockerLike);

    const mgr = new ProfileVolumeManager(dockerClient, { dataDir, hostDataDir: dataDir });
    const dlDir = await mgr.ensureDownloadsDir("chr_dl", "chrome");
    await fs.promises.writeFile(path.join(dlDir.containerPath, "report.txt"), "hello-dl", "utf8");
    await fs.promises.symlink("/etc/passwd", path.join(dlDir.containerPath, "escape-link")).catch(() => {});

    const list = await mgr.listDownloads("chr_dl", "chrome");
    expect(list.map((f) => f.filename)).toEqual(["report.txt"]);

    const read = await mgr.readDownloadFile("chr_dl", "report.txt", "chrome");
    expect(read.buffer.toString("utf8")).toBe("hello-dl");

    await expect(mgr.readDownloadFile("chr_dl", "../secret", "chrome")).rejects.toThrowError(ManagerError);
    await expect(mgr.readDownloadFile("chr_dl", "escape-link", "chrome")).rejects.toThrowError(ManagerError);

    const deleted = await mgr.deleteDownloadFile("chr_dl", "report.txt", "chrome");
    expect(deleted).toEqual({ deleted: true, filename: "report.txt" });
    expect(await mgr.listDownloads("chr_dl", "chrome")).toEqual([]);
  });
});
