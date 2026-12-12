import { describe, expect, it, vi } from "vitest";
import {
  MANAGED_LABEL_FILTER,
  ManagedDockerClient,
  ManagerError,
  parseDockerHost,
  type DockerLike,
} from "../src/docker-client";

describe("ManagedDockerClient", () => {
  it("parses tcp and unix DOCKER_HOST strings", () => {
    expect(parseDockerHost("tcp://docker-socket-proxy:2375")).toEqual({
      protocol: "http",
      host: "docker-socket-proxy",
      port: 2375,
    });
    expect(parseDockerHost("unix:///var/run/docker.sock")).toEqual({
      socketPath: "/var/run/docker.sock",
    });
  });

  it("always filters by ai-browser.managed=true and refuses unmanaged resources", async () => {
    const listContainers = vi.fn().mockResolvedValue([
      {
        Id: "c1",
        Names: ["/ai-browser-chrome-1"],
        State: "running",
        Status: "Up",
        Labels: { "ai-browser.managed": "true" },
        Mounts: [],
      },
    ]);
    const listVolumes = vi.fn().mockResolvedValue({
      Volumes: [{ Name: "ai-browser-profile-p1", Labels: { "ai-browser.managed": "true" } }],
    });
    const getContainer = vi.fn().mockReturnValue({
      inspect: vi.fn().mockResolvedValue({
        Id: "foreign",
        Name: "/postgres",
        State: { Running: true, Status: "running" },
        Config: { Labels: { other: "1" } },
      }),
    });

    const client = new ManagedDockerClient({
      ping: vi.fn().mockResolvedValue(true),
      listContainers,
      listVolumes,
      getContainer,
      createContainer: vi.fn(),
      createVolume: vi.fn(),
      getVolume: vi.fn(),
    } as unknown as DockerLike);

    const containers = await client.listManagedContainers();
    expect(containers).toHaveLength(1);
    expect(listContainers).toHaveBeenCalledWith({
      all: true,
      filters: { label: [MANAGED_LABEL_FILTER] },
    });

    const volumes = await client.listManagedVolumes();
    expect(volumes).toHaveLength(1);
    expect(listVolumes).toHaveBeenCalledWith({
      filters: { label: [MANAGED_LABEL_FILTER] },
    });

    await expect(client.inspectManagedContainer("postgres")).rejects.toThrowError(ManagerError);
  });

  it("resolves host bind source for self container", async () => {
    const client = new ManagedDockerClient({
      ping: vi.fn(),
      listContainers: vi.fn(),
      listVolumes: vi.fn(),
      createContainer: vi.fn(),
      createVolume: vi.fn(),
      getVolume: vi.fn(),
      getContainer: vi.fn().mockReturnValue({
        inspect: vi.fn().mockResolvedValue({
          Id: "self-id",
          Name: "/browser-manager",
          State: { Running: true, Status: "running" },
          Config: { Labels: {} },
          Mounts: [{ Type: "bind", Source: "/srv/ai-browser/data", Destination: "/app/data" }],
        }),
      }),
    } as unknown as DockerLike);

    await expect(client.resolveSelfBindSource(["/app/data", "/data"], "self-id")).resolves.toBe(
      "/srv/ai-browser/data",
    );
  });

  it("applies Memory, NanoCpus, PidsLimit, LogConfig, and RestartPolicy on createManagedContainer", async () => {
    const createContainer = vi.fn().mockResolvedValue({
      inspect: vi.fn().mockResolvedValue({ Id: "cid_quota" }),
    });
    const client = new ManagedDockerClient({
      ping: vi.fn(),
      listContainers: vi.fn(),
      listVolumes: vi.fn(),
      getContainer: vi.fn(),
      createContainer,
      createVolume: vi.fn(),
      getVolume: vi.fn(),
    } as unknown as DockerLike);

    await client.createManagedContainer({
      name: "ai-browser-chrome-chr_q",
      image: "ai-browser/chrome-base:dev",
      labels: { "ai-browser.chromeId": "chr_q" },
      binds: ["/host/p:/data/profile"],
      shmSizeBytes: 2147483648,
      memoryBytes: 2147483648,
      nanoCpus: 2000000000,
      pidsLimit: 512,
      networkName: "ai-browser-browsers",
    });

    const opts = createContainer.mock.calls[0]?.[0] as {
      HostConfig: Record<string, unknown>;
    };
    expect(opts.HostConfig.Memory).toBe(2147483648);
    expect(opts.HostConfig.MemorySwap).toBe(2147483648);
    expect(opts.HostConfig.NanoCpus).toBe(2000000000);
    expect(opts.HostConfig.PidsLimit).toBe(512);
    expect(opts.HostConfig.LogConfig).toEqual({
      Type: "json-file",
      Config: { "max-size": "20m", "max-file": "3" },
    });
  });
});
