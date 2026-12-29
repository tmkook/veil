import { expect, test } from "bun:test";
import { catalog, modelFor, type Device } from "@/devices/catalog";
import { template } from "@/devices/templates";

test("每个可选型号生成合法的显示与硬件模板且不预设手动覆盖项", () => {
  for (const device of Object.keys(catalog) as Device[]) {
    for (const model of catalog[device]) {
      if (model.example) continue;
      const target = template(device, model.id);
      expect(Number(target.screenWidth)).toBeGreaterThan(0);
      expect(Number(target.screenHeight)).toBeGreaterThan(0);
      expect(Number(target.dpr)).toBeGreaterThan(0);
      expect(Number(target.cores)).toBeGreaterThan(0);
      expect([
        target.audio,
        target.canvas,
        target.webgl,
        target.font,
        target.memory,
      ]).toEqual(["", "", "", "", ""]);
      expect(target.userAgent).toBe("");
    }
  }
});

test("iPhone 16 保留面板和触控配置", () => {
  expect(modelFor("iPhone", "ip16").panel).toEqual([1179, 2556]);
  expect(template("iPhone", "ip16")).toMatchObject({
    width: "393",
    height: "852",
    touch: "1",
    mobile: "1",
    userAgent: "",
  });
});
