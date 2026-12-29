import { expect, test } from "bun:test";
import {
  adapterFor,
  capabilities,
  effectiveSettings,
} from "@/engines/adapters";
import type { Profile } from "@/core/profiles";
test("版本隔离和有效参数不会污染用户原始配置", () => {
  const fixed = capabilities(
    "darwin-arm64",
    "cloakbrowser",
    "145.0.7632.109.2",
  );
  expect(fixed.fixedAudio).toBe(48000);
  expect(
    capabilities("darwin-arm64", "cloakbrowser", "future").audioChecked,
  ).toBe(false);
  expect(
    capabilities("win32-x64", "cloakbrowser", "145.0.7632.109.2").fixedAudio,
  ).toBeNull();
  expect(
    capabilities("darwin-arm64", "fingerprint-chromium", "148.0.7778.215")
      .fixedAudio,
  ).toBeNull();
  expect(adapterFor("cloakbrowser")).not.toBe(
    adapterFor("fingerprint-chromium"),
  );
  const profile = {
    page: { audio: "96000" },
    fingerprint: { serviceWorkers: "allow" },
    blockImages: true,
  } as Profile;
  const settings = effectiveSettings(profile, fixed.fixedAudio);
  expect(settings.page.audio).toBe("");
  expect(settings.context.serviceWorkers).toBe("block");
  expect(profile.page.audio).toBe("96000");
  expect(profile.fingerprint.serviceWorkers).toBe("allow");

  const desktopVendor = effectiveSettings(
    {
      engine: "cloakbrowser",
      device: "Windows",
      modelId: "xps9310",
      page: { audio: "" },
      fingerprint: { serviceWorkers: "allow" },
      blockImages: false,
    } as unknown as Profile,
    null,
    "145.0.7632.109.2",
  );
  expect(desktopVendor.context.userAgent).toBeUndefined();

  const iphoneVendor = effectiveSettings(
    {
      engine: "fingerprint-chromium",
      device: "iPhone",
      modelId: "ip16",
      page: { audio: "" },
      fingerprint: { serviceWorkers: "allow" },
      blockImages: false,
    } as unknown as Profile,
    null,
    "148.0.7778.215",
  );
  expect(iphoneVendor.context.userAgent).toContain("iPhone OS 18_5");
  expect(iphoneVendor.context.userAgent).toContain("CriOS/148.0.0.0");

  const iphoneCustom = effectiveSettings(
    {
      engine: "fingerprint-chromium",
      device: "iPhone",
      modelId: "ip16",
      page: { audio: "" },
      fingerprint: { serviceWorkers: "allow", userAgent: "Custom/1.0" },
      blockImages: false,
    } as unknown as Profile,
    null,
    "148.0.7778.215",
  );
  expect(iphoneCustom.context.userAgent).toBe("Custom/1.0");
});
