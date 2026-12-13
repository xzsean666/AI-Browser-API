import { describe, expect, it } from "vitest";
import { describeControlMode } from "../src/lib/ui-helpers";
import { buildCreateChromePayload } from "../src/components/ChromeForm";
import { VNC_STREAM_PRESETS, buildVncWebSocketUrl, getVncStreamPreset } from "../src/components/VncViewer";

describe("Chrome & VNC UI Helpers", () => {
  it("constructs createChrome payloads cleanly for new vs existing profiles", () => {
    expect(
      buildCreateChromePayload({
        name: "Ops Chrome",
        profileMode: "new",
        profileId: "",
        profileName: "Ops Profile",
        autoStart: true,
      }),
    ).toEqual({
      name: "Ops Chrome",
      profileMode: "new",
      profileName: "Ops Profile",
      autoStart: true,
    });

    expect(
      buildCreateChromePayload({
        name: "Ops Chrome 2",
        profileMode: "existing",
        profileId: "prof_1",
        profileName: "",
        autoStart: false,
      }),
    ).toEqual({
      name: "Ops Chrome 2",
      profileMode: "existing",
      profileId: "prof_1",
      autoStart: false,
    });

    expect(
      buildCreateChromePayload({
        name: "Auto Restart Chrome",
        profileMode: "new",
        profileId: "",
        profileName: "",
        autoStart: true,
        autoRestartOnIdle: true,
        proxyId: "prx_1080",
      }),
    ).toEqual({
      name: "Auto Restart Chrome",
      profileMode: "new",
      autoStart: true,
      autoRestartOnIdle: true,
      proxyId: "prx_1080",
    });
  });

  it("builds VNC WebSocket URLs using single-use ticket wsPath without long-lived tokens", () => {
    const wsUrl = buildVncWebSocketUrl(
      "/ws/vnc/chr_1?ticket=tkt_abc",
      { protocol: "http:", hostname: "localhost" },
      "ws://127.0.0.1:3001",
    );
    expect(wsUrl).toBe("ws://127.0.0.1:3001/ws/vnc/chr_1?ticket=tkt_abc");
    expect(
      buildVncWebSocketUrl(
        "/ws/vnc/chr_1?ticket=tkt_abc",
        { protocol: "https:", hostname: "ops.example.com", host: "ops.example.com" },
        "",
      ),
    ).toBe("wss://ops.example.com/ws/vnc/chr_1?ticket=tkt_abc");
    expect(
      buildVncWebSocketUrl(
        "/ws/vnc/chr_1?ticket=tkt_abc",
        { protocol: "http:", hostname: "10.0.0.12", port: "3000" },
        "",
      ),
    ).toBe("ws://10.0.0.12:3001/ws/vnc/chr_1?ticket=tkt_abc");
    expect(
      buildVncWebSocketUrl(
        "/ws/vnc/chr_1?ticket=tkt_abc",
        { protocol: "http:", hostname: "192.168.1.50", port: "10300" },
        "",
        "10301",
      ),
    ).toBe("ws://192.168.1.50:10301/ws/vnc/chr_1?ticket=tkt_abc");
    expect(describeControlMode("human_takeover").badgeClass).toBe("err");
    expect(describeControlMode("paused_waiting_human").badgeClass).toBe("warn");

    expect(VNC_STREAM_PRESETS[0]?.id).toBe("smooth");
    expect(getVncStreamPreset("smooth")).toMatchObject({
      qualityLevel: 1,
      compressionLevel: 0,
    });
    expect(getVncStreamPreset("hq").qualityLevel).toBe(8);
  });
});
