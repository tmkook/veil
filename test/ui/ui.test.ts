import { startLab } from "../../tools/remote-test";
import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { platformKey } from "@/engines/catalog";
test.skipIf(!process.env.TEST_CHROME)(
  "工作台增删改、主题和移动布局",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "studio-ui-"));
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response(""),
    });
    const port = String(server.port);
    await server.stop(true);
    if (process.env.TEST_ENGINES) {
      mkdirSync(join(dir, "engines"));
      for (const id of process.env.TEST_ENGINES.split(",")) {
        symlinkSync(
          resolve(process.env.TEST_ENGINE_ROOT || ".data/engines", id),
          join(dir, "engines", id),
          "dir",
        );
      }
    }
    const proc = Bun.spawn(["bun", "src/main.ts"], {
      env: {
        ...process.env,
        PROFILE_ROOT: dir,
        STUDIO_HEADLESS: "1",
        PORT: port,
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      await proc.stdout.getReader().read();
      const page = await browser.newPage({
        viewport: { width: 1280, height: 860 },
      });
      page.setDefaultTimeout(3000);
      page.on("pageerror", (e) => console.error(e));
      page.on("console", (msg) => {
        if (msg.type() === "error") console.error(msg.text());
      });
      page.on("dialog", async (d) => {
        await d.accept();
      });
      const click = async (name: string) =>
        page.getByRole("button", { name, exact: true }).first().click();
      await page.goto("http://127.0.0.1:" + port);
      expect(await page.locator("body").innerText()).not.toContain("Profile");
      const setup = page.locator(".setupNotice");
      if (!process.env.TEST_ENGINES && platformKey()) {
        expect(await setup.innerText()).toContain("未检测到可用内核");
        await click("下载内核");
        await page.locator("#settings .engineRow").first().waitFor();
        await click("关闭设置");
      } else if (process.env.TEST_ENGINES) expect(await setup.count()).toBe(0);
      async function checkInputSettings() {
        const unprotected = await page
          .locator("input:not([type=checkbox],[type=file]), textarea")
          .evaluateAll((inputs) =>
            inputs
              .filter(
                (el) =>
                  el.getAttribute("autocapitalize") !== "off" ||
                  el.getAttribute("autocorrect") !== "off" ||
                  el.getAttribute("spellcheck") !== "false" ||
                  el.getAttribute("writingsuggestions") !== "false",
              )
              .map((el) => el.getAttribute("name") || el.id || el.tagName),
          );
        expect(unprotected).toEqual([]);
      }
      await click("创建窗口");
      await checkInputSettings();
      expect(
        await page
          .locator(".generalFields h2, .deviceFields h2 button")
          .count(),
      ).toBe(0);
      await click("设置");
      await click("诊断工具");
      expect(await page.locator(".diagnostics h3").allTextContents()).toEqual([
        "环境检测",
        "指纹自检",
      ]);
      expect(
        await page.locator(".diagnostics .preflightBody").isVisible(),
      ).toBe(true);
      await page.locator(".diagnostics .preflightDetails").waitFor();
      expect(
        await page
          .locator(".diagnostics .preflightRow .preflightSummary")
          .isVisible(),
      ).toBe(true);
      expect(
        await page
          .locator(".diagnostics .preflightRow")
          .getByRole("button", { name: "重新检测", exact: true })
          .isVisible(),
      ).toBe(true);
      expect(
        await page
          .locator(".diagnostics .preflightDetails")
          .getAttribute("open"),
      ).toBeNull();
      expect(
        await page.locator(".diagnostics .preflightList").isVisible(),
      ).toBe(false);
      expect(await page.locator(".diagnostics [name=details]").count()).toBe(0);
      expect(await page.locator("[name=diagnosticProfile]").isDisabled()).toBe(
        true,
      );
      expect(
        await page.getByRole("button", { name: "执行自检" }).isDisabled(),
      ).toBe(true);
      const key = platformKey();
      if (key && !process.env.TEST_ENGINES) {
        await page
          .locator(".diagnostics .preflightDetails > summary")
          .filter({ hasText: "完整报告" })
          .click();
        expect(
          await page.locator(".diagnostics .preflightList").isVisible(),
        ).toBe(true);
        const card = page
          .locator(".diagnostics .preflightCard")
          .filter({ hasText: "浏览器内核" });
        await card
          .getByRole("button", { name: "前往下载", exact: true })
          .waitFor();
        expect((await card.innerText()).replace(/\s/g, "")).toBe(
          "浏览器内核未检测到可用内核，请先下载浏览器内核。前往下载",
        );
        await click("前往下载");
      } else {
        await click("内核管理");
      }
      const vendor = Boolean(key);
      expect(await page.locator(".engineRow").count()).toBe(
        key === "darwin-x64" ? 2 : vendor ? 3 : 0,
      );
      expect(
        await page.locator("[name=engine] option[value^=chromium-]").count(),
      ).toBe(0);
      if (process.env.UI_PREVIEW)
        await page.screenshot({ path: "/private/tmp/studio-engines.png" });
      if (process.env.TEST_ENGINES?.includes("fingerprint-chromium")) {
        await page
          .locator(".engineRow")
          .filter({ hasText: "Fingerprint Chromium" })
          .getByText("设为默认")
          .click();
        await page.waitForFunction(
          () =>
            document.querySelector<HTMLSelectElement>("[name=engine]")
              ?.value === "fingerprint-chromium",
        );
      }
      const lab = startLab(0);
      const control = await browser.newPage();
      control.setDefaultTimeout(5000);
      await control.goto(lab.url);
      const keyParam = new URL(lab.endpoint).search;
      try {
        await click("远程控制");
        await checkInputSettings();
        expect(await page.getByText("授权令牌").count()).toBe(0);
        const nameInput = page.locator("#remote-device-name");
        await page.locator("#remote-device-name:enabled").waitFor();
        const autoName = await nameInput.inputValue();
        expect(autoName).toMatch(/.+-.+-.+/);
        const deviceId = (
          await page.locator(".remoteDeviceId").innerText()
        ).match(/[0-9a-f-]{36}/)?.[0];
        expect(deviceId).toBeTruthy();
        await nameInput.fill("测试设备");
        const address = page.locator("[name=remote-url]");
        await address.fill(lab.endpoint);
        await page.getByRole("switch").click();
        await page
          .locator(".connectionStatus strong")
          .filter({ hasText: "ms" })
          .waitFor();
        await control
          .locator("#identity")
          .filter({ hasText: "测试设备 · " + deviceId })
          .waitFor();
        await nameInput.fill("在线改名");
        const saveName = page
          .locator(".remotePanel")
          .getByRole("button", { name: "保存", exact: true });
        await saveName.click();
        await control
          .locator("#identity")
          .filter({ hasText: "在线改名 · " + deviceId })
          .waitFor();
        await nameInput.fill("");
        await saveName.click();
        await control
          .locator("#identity")
          .filter({ hasText: autoName + " · " + deviceId })
          .waitFor();
        expect(await page.getByRole("switch").isChecked()).toBe(true);
        expect(await address.inputValue()).toBe(lab.endpoint);
        await click("通用设置");
        await page
          .locator("#settings")
          .getByRole("button", { name: "远程控制", exact: true })
          .click();
        await page.locator("#remote-url-input[readonly]").waitFor();
        expect(await address.inputValue()).toBe(lab.endpoint);
        expect(
          await page.evaluate(() => localStorage.getItem("remoteAddress")),
        ).toBeNull();
        expect(
          await page.evaluate(async () => (await fetch("/remote")).text()),
        ).not.toContain(keyParam);
        expect(
          await page.evaluate(async () => (await fetch("/api")).text()),
        ).not.toContain(keyParam);
        if (process.env.UI_PREVIEW)
          await page.screenshot({ path: "/private/tmp/studio-remote.png" });
        expect(await control.locator("#template option").count()).toBe(0);
        await control.selectOption("#device", "all");
        await control
          .locator('#template option[value="xps9310"]')
          .waitFor({ state: "attached" });
        await control.selectOption("#device", "iPhone");
        await control.selectOption("#template", "ip13");
        expect(
          await control.locator('#template option[value="xps9310"]').count(),
        ).toBe(0);
        await control.fill("#createNote", "远程备注");
        await control.fill("#createEntry", "https://example.com/");
        await control.fill("#createProxy", "http://localhost:8080");
        await control.check("#createBlockImages");
        await control.click("#create");
        await page
          .locator('nav [aria-label="iPhone 13"]')
          .waitFor({ state: "attached", timeout: 5000 });
        const stored = await page.evaluate(
          async () => (await (await fetch("/api")).json()).profiles[0],
        );
        expect(stored).toMatchObject({
          note: "远程备注",
          entries: ["https://example.com/"],
          proxy: "http://localhost:8080",
          blockImages: true,
        });
        await control.fill("#profileName", "Remote update");
        await control.fill("#profileTag", "QA");
        await control.click("#update");
        await page
          .locator('nav [aria-label="Remote update"]')
          .waitFor({ state: "attached", timeout: 5000 });
        control.once("dialog", (dialog) => dialog.accept());
        await control.click("#remove");
        await page
          .locator("nav .profileItem")
          .waitFor({ state: "detached", timeout: 5000 });
        await click("断开连接");
        await page.getByText("未连接", { exact: true }).waitFor();
        expect(await address.inputValue()).toBe(lab.endpoint);
        expect(await address.isEditable()).toBe(true);
        await address.fill("wss://example.com/edit");
        await page.waitForResponse(
          (response) =>
            response.url().endsWith("/remote") &&
            response.request().method() === "GET",
        );
        expect(await address.inputValue()).toBe("wss://example.com/edit");
        expect(await page.getByRole("switch").isChecked()).toBe(false);
      } finally {
        await control.close();
        await lab.server.stop(true);
      }
      await click("关闭设置");
      const name = page.locator("[name=name]");
      await name.pressSequentially("iPhone -- Teh aBc_123");
      expect(await name.inputValue()).toBe("iPhone -- Teh aBc_123");
      await name.fill("Mobile QA");
      const entry = page.locator("#startUrls");
      const gaps = await entry.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return [
          rect.top -
            document
              .querySelector("label[for=startUrls]")!
              .getBoundingClientRect().bottom,
          el.closest("section")!.getBoundingClientRect().bottom - rect.bottom,
        ];
      });
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(8);
      await entry.fill("https://example.com/\n\nbad-url");
      await click("保存");
      expect(await entry.evaluate((el) => el === document.activeElement)).toBe(
        true,
      );

      await page
        .locator("[name=entry]")
        .fill("https://example.com/\nhttps://example.org/");
      expect(
        await page.locator("[name=scriptSource], [name=pwa]").count(),
      ).toBe(0);
      await page.locator("[name=tag]").fill("QA");
      await page.locator("[name=blockImages]").check();
      const brand = page.locator("[name=brand]");
      const model = page.locator("[name=modelId]");
      expect(await brand.count()).toBe(0);
      expect(await model.inputValue()).toBe("xps9310");
      const ua = page.locator("[name=userAgent]");
      const preview = page.locator("#uaPreview");
      expect(await page.locator("[name=userAgent]").count()).toBe(1);
      expect(
        await page.locator("[name=uaFamily],[name=uaPreset]").count(),
      ).toBe(0);
      expect(await ua.isVisible()).toBe(true);
      expect(await preview.inputValue()).toContain("Windows NT 10.0");
      expect(await preview.inputValue()).toContain("Chrome/");
      await model.selectOption("sl5-13");
      expect(await page.locator("[name=touch]").inputValue()).toBe("1");
      const types = page.locator(".devices button");
      expect(await types.allTextContents()).toEqual([
        "Windows",
        "MacBook",
        "iPhone",
        "Android",
        "Tablet",
      ]);
      expect(await model.locator('option[value="pro16-m2"]').count()).toBe(0);
      expect(await model.locator('option[value="ip13"]').count()).toBe(0);
      expect(await model.locator('option[value="mi1"]').count()).toBe(0);
      await click("MacBook");
      expect(await model.locator('option[value="xps9310"]').count()).toBe(0);
      await model.selectOption("pro16-m2");
      expect(await page.locator("[name=screenWidth]").inputValue()).toBe(
        "1728",
      );
      expect(await preview.inputValue()).toContain(
        "Macintosh; Intel Mac OS X 10_15_7",
      );
      expect(await preview.inputValue()).toContain("Chrome/");
      await click("Android");
      expect(await model.locator('option[value="xps9310"]').count()).toBe(0);
      expect(await model.locator('option[value="pro16-m2"]').count()).toBe(0);
      expect(await model.locator('option[value="ip13"]').count()).toBe(0);
      await model.selectOption("mi1");
      expect(await page.locator("[name=memory]").inputValue()).toBe("");
      await model.selectOption({ label: "OnePlus 6" });
      expect(await preview.inputValue()).toContain("Android 11; ONEPLUS A6003");
      expect(await preview.inputValue()).toContain("Chrome/");
      expect(
        await model.locator('option[value="redmi16-example"]').count(),
      ).toBe(0);
      await model.selectOption("a55");
      expect(await preview.inputValue()).toContain("Android 14; SM-A556B");
      expect(await preview.inputValue()).toContain("Chrome/");
      const fingerprint = page.locator(".fingerprintOptions");
      expect(await page.locator(".modelSummary .random").isVisible()).toBe(
        true,
      );
      expect(await fingerprint.getAttribute("open")).toBeNull();
      const toggle = fingerprint.locator("summary");
      expect(await page.locator(".deviceFields h2").innerText()).toContain(
        "设备指纹",
      );
      expect(await toggle.innerText()).toBe("");
      expect(
        await page
          .locator(".deviceFields h2 + .modelSummary + .deviceRow")
          .isVisible(),
      ).toBe(true);
      expect(await page.locator(".deviceFields .alert").count()).toBe(0);
      const locale = fingerprint.locator("[name=locale]");
      expect(await locale.isVisible()).toBe(false);
      await toggle.click();
      expect(await locale.isVisible()).toBe(true);
      expect(
        await toggle.evaluate(
          (el) =>
            Math.abs(
              el.getBoundingClientRect().bottom -
                el.parentElement!.getBoundingClientRect().bottom,
            ) < 1,
        ),
      ).toBe(true);
      await locale.fill("de-DE");
      await toggle.click();
      expect(await locale.isVisible()).toBe(false);
      await toggle.press("Enter");
      expect(await locale.inputValue()).toBe("de-DE");
      expect(
        await fingerprint
          .locator("h2,h3")
          .filter({ hasText: /指纹设置|屏幕与输入|硬件与渲染/ })
          .count(),
      ).toBe(0);
      expect(
        await fingerprint
          .locator(".grid")
          .filter({ has: page.locator("[name=screenWidth]") })
          .locator(
            "[name=cores], [name=memory], [name=font], [name=canvas], [name=webgl], [name=audio], [data-fixed-audio]",
          )
          .count(),
      ).toBe(6);
      expect(await fingerprint.getByText(/交换宽高|恢复默认/).count()).toBe(0);
      expect(await page.getByText("User-Agent", { exact: true }).count()).toBe(
        1,
      );
      expect(await ua.isVisible()).toBe(true);
      expect(
        await page.locator("#editor .caption, #startInfo, .syncBadge").count(),
      ).toBe(0);
      expect(
        await fingerprint
          .getByText(/随机 UA|外观、布局与无障碍偏好|^定位$/)
          .count(),
      ).toBe(0);
      expect(await ua.inputValue()).toContain("Android 14; SM-A556B");
      expect(await preview.inputValue()).toContain("Chrome/");
      expect(await page.locator(".uaPreview small").innerText()).toBe(
        "跟随设备与内核",
      );
      expect(await page.locator("[name=dpr]").inputValue()).toBe("2.25");
      await page.locator("[name=locale]").fill("de-DE");
      await page.locator("[name=webrtc]").selectOption("public-only");
      await model.selectOption("rn14p");
      if (process.env.UI_PREVIEW) {
        await page.locator("main").evaluate((el) => (el.scrollTop = 0));
        await page
          .locator("[role=status]")
          .waitFor({ state: "hidden", timeout: 4000 });
        await page.screenshot({ path: "/private/tmp/studio-model.png" });
      }
      await click("iPhone");
      const width = page.locator("[name=width]");
      expect(await model.inputValue()).toBe("ip13");
      expect(await width.inputValue()).toBe("390");
      expect(await page.locator("[name=touch]").inputValue()).toBe("1");

      await model.selectOption({ label: "iPhone 6" });
      expect(await page.locator(".modelStats").innerText()).toContain("iOS 12");
      await model.selectOption("ip18pm");
      expect(await width.inputValue()).toBe("440");
      await model.selectOption("ip13");
      const first = await preview.inputValue();
      expect(first).toContain("iPhone; CPU iPhone OS 17_5 like Mac OS X");
      expect(first).toContain("CriOS/");
      expect(first).not.toContain("Version/");
      expect(await page.locator(".modelStats").innerText()).toContain("iOS 27");
      await click("Tablet");
      for (const [id, w, token] of [
        ["ipad-air11", "820", "iPad; CPU OS 27_0"],
        ["mi-pad7", "1068", "Android 15; Xiaomi Pad 7"],
        ["matepad115s", "920", "Android 12; MatePad 11.5 S"],
      ]) {
        await model.selectOption(id);
        expect(await width.inputValue()).toBe(w);
        expect(await preview.inputValue()).toContain(token);
        expect(await page.locator("[name=touch]").inputValue()).toBe("1");
      }
      await click("iPhone");
      await model.selectOption("ip16");
      expect(await preview.inputValue()).toContain(
        "iPhone; CPU iPhone OS 18_5 like Mac OS X",
      );
      expect(await preview.inputValue()).toContain("CriOS/");
      expect(await preview.inputValue()).not.toContain("Version/");
      const statsText = await page.locator(".modelStats").innerText();
      expect(statsText).toContain("393 × 852 · 3×");
      expect(statsText).toContain("6 CPU");
      expect(statsText).not.toMatch(
        /布局模拟|物理分辨率|模拟|处理器|内存|触控/,
      );
      await model.selectOption("ip13");
      expect(await preview.inputValue()).toBe(first);
      expect(
        await page
          .locator(".fingerprintOptions .grid + .grid")
          .evaluate((el) => getComputedStyle(el).marginTop),
      ).toBe("15px");
      await ua.fill("QA/2");
      expect(await preview.inputValue()).toBe("QA/2");
      expect(await page.locator(".uaPreview small").innerText()).toBe(
        "手动覆盖",
      );
      await click("再次随机");
      expect(await ua.inputValue()).toBe("QA/2");
      await ua.fill("");
      expect(await ua.inputValue()).toBe("");
      await ua.blur();
      expect(await preview.inputValue()).toContain("Mozilla/5.0");
      await ua.fill("QA/3");
      await click("恢复同步");
      expect(await preview.inputValue()).toContain("Mozilla/5.0");
      expect(await page.locator(".uaPreview small").innerText()).toBe(
        "跟随设备与内核",
      );
      expect(await width.inputValue()).not.toBe("390");
      expect(await page.locator("[name=locale]").inputValue()).toBe("de-DE");
      expect(await page.locator("[name=webrtc]").inputValue()).toBe(
        "public-only",
      );
      await page.locator("[name=webrtc]").selectOption("proxy-only");
      expect(await name.inputValue()).toBe("Mobile QA");
      await model.selectOption("ip13");
      await width.fill("320");
      await model.selectOption("ip18pm");
      await model.selectOption("ip13");
      expect(await width.inputValue()).toBe("390");
      expect(await preview.inputValue()).toBe(first);
      await page.locator("[name=cores]").fill("7");
      await page.locator("[name=memory]").selectOption("2");
      expect(await page.locator(".modelStats").innerText()).toContain(
        "7 CPU · 2 GiB",
      );
      expect(await page.locator('[data-policy="block"]').count()).toBe(1);
      if (
        process.env.TEST_ENGINES?.includes("cloakbrowser") &&
        process.env.TEST_ENGINES?.includes("fingerprint-chromium") &&
        platformKey() === "darwin-arm64"
      ) {
        await page
          .locator("[name=engine]")
          .selectOption("fingerprint-chromium");
        const before = await preview.inputValue();
        await ua.fill("Custom/2");
        await page.locator("[name=engine]").selectOption("cloakbrowser");
        expect(await ua.inputValue()).toBe("Custom/2");
        await click("恢复同步");
        expect(await preview.inputValue()).not.toBe(before);
        expect(await model.inputValue()).toBe("ip13");
        await page.locator("[data-fixed-audio]").waitFor();
      }
      if (await page.locator("[data-fixed-audio]").count()) {
        expect(await page.locator("[data-fixed-audio]").innerText()).toContain(
          "48 kHz",
        );
        await page
          .locator("[name=engine]")
          .selectOption("fingerprint-chromium");
      }
      await page.locator("[name=audio]").selectOption("44100");
      if (process.env.UI_PREVIEW) {
        await page
          .locator("[name=cores]")
          .evaluate((el) => el.scrollIntoView({ block: "center" }));
        await page.screenshot({ path: "/private/tmp/studio-device.png" });
      }
      await ua.fill("Studio QA/2");
      expect(
        await page.locator("[name=latitude],[name=longitude]").count(),
      ).toBe(0);
      const geoPerm = page.locator("[name=geoPermission]");
      const coordsInput = page.locator("[name=coordinates]");
      expect(await geoPerm.inputValue()).toBe("prompt");
      await coordsInput.fill("95,120");
      await click("保存");
      expect(
        await coordsInput.evaluate((el) => el === document.activeElement),
      ).toBe(true);
      await geoPerm.selectOption("allow");
      await coordsInput.fill("31.2304,121.4737");
      await page.locator("[name=accuracy]").fill("15");
      await page.locator("[name=screenHeight]").fill("900");
      await page.locator("[name=contrast]").selectOption("more");
      expect(await fingerprint.getByText(/指纹覆盖矩阵/).count()).toBe(0);
      await page.locator("main").evaluate((el) => (el.scrollTop = 0));
      if (process.env.UI_PREVIEW)
        await page.screenshot({ path: "/private/tmp/studio-preview.png" });
      await click("保存");
      await page.locator("nav button").waitFor();
      expect(await page.locator("[name=blockImages]").isChecked()).toBe(true);
      expect(await page.locator("[name=tag]").inputValue()).toBe("QA");
      expect(
        await page.locator(".statusActions button").allTextContents(),
      ).toEqual(["自动化", "打开浏览器"]);
      expect(await page.locator(".statusChips span").count()).toBe(2);
      expect(await page.locator(".status").innerText()).not.toMatch(
        /WebRTC|Chromium|CloakBrowser/,
      );
      expect(await page.locator("main").getByText("执行自检").count()).toBe(0);
      expect(await page.locator("nav .rowMeta").innerText()).toBe("尚未使用");
      await click("设置");
      await click("自动脚本");
      expect(await page.locator(".sections .chosen").innerText()).toBe(
        "自动脚本",
      );
      expect(
        await page.locator(".globalScripts [name=runProfile]").count(),
      ).toBe(0);
      await checkInputSettings();
      await page.locator("input[type=file]").setInputFiles({
        name: "page-title.js",
        mimeType: "text/javascript",
        buffer: Buffer.from(
          '// @uuid page-title\n// @author Veil\n// @name 读取页面标题\n// @version 1.0.0\n// @inputs {"prefix":{"type":"string","title":"报告前缀","default":"页面检查"},"includeCount":{"type":"boolean","title":"统计链接","default":true}}\nconst page=await launch()\nawait page.goto("https://example.com/")\nreturn {label:params.prefix,title:await page.title(),links:params.includeCount?await page.locator("a").count():null}\n',
        ),
      });
      await click("添加");
      await click("保存脚本");
      await page
        .locator(".globalScripts .scriptList")
        .getByText("读取页面标题")
        .waitFor();
      if (process.env.UI_PREVIEW)
        await page.screenshot({ path: "/private/tmp/studio-script.png" });
      if (process.env.TEST_ENGINES?.includes("fingerprint-chromium")) {
        const local = Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: () =>
            new Response("<title>Form QA</title>", {
              headers: { "Content-Type": "text/html" },
            }),
        });
        try {
          await page
            .locator(".globalScripts")
            .getByText("编辑", { exact: true })
            .click();
          const code = page.locator(".globalScripts textarea");
          await code.waitFor();
          await code.fill(
            (await code.inputValue()).replace(
              "https://example.com/",
              local.url.href,
            ),
          );
          await click("保存脚本");
          await click("关闭设置");
          await click("自动化");
          await page
            .locator(".automationDropdown [role=menuitem]")
            .filter({ hasText: "读取页面标题" })
            .click();
          await page.locator("#automationDialog").waitFor();
          expect(
            await page
              .locator('#automationDialog [name="param.includeCount"]')
              .isChecked(),
          ).toBe(true);
          await page
            .locator('#automationDialog [name="param.prefix"]')
            .fill("UI checked");
          await page
            .locator("#automationDialog")
            .getByRole("button", { name: "开始执行" })
            .click();
          const output = page.locator("#automationDialog .resultPanel pre");
          await output.waitFor({ timeout: 10000 });
          expect(await output.innerText()).toContain("UI checked");
          expect(await output.innerText()).toContain("Form QA");
          await page
            .locator("#automationDialog")
            .getByRole("button", { name: "关闭", exact: true })
            .first()
            .click();
        } finally {
          local.stop(true);
        }
      } else {
        await click("关闭设置");
      }
      if (process.env.TEST_ENGINES?.includes("fingerprint-chromium")) {
        // The test host enforces headless execution and closes its task window.
        expect(
          await page.getByRole("button", { name: "关闭", exact: true }).count(),
        ).toBe(0);
        await page
          .getByRole("button", { name: "打开浏览器", exact: true })
          .waitFor();
      }
      const seed = page.locator("[name=seed]");
      const savedSeed = vendor ? await seed.inputValue() : "";
      await click("复制");
      if (vendor) {
        expect(await seed.inputValue()).not.toBe(savedSeed);
        if (!(await seed.isVisible())) await toggle.click();
        await seed.fill("65234");
        await click("随机种子");
        expect(await seed.inputValue()).not.toBe("65234");
      }
      await page.waitForSelector("input[name=name]");
      await name.fill("copy");
      await entry.fill("");
      await click("保存");
      await page.waitForFunction(
        () => document.querySelectorAll("nav button").length === 2,
      );
      await name.fill("x");
      await click("重置");
      expect(await name.inputValue()).toBe("copy");
      await name.fill("Staging");
      await click("保存");
      await page.locator("nav").getByText("Staging").waitFor();
      expect(await page.locator(".settings").textContent()).toBe("");
      await page.emulateMedia({ colorScheme: "dark" });
      await page.locator("html.dark").waitFor({ state: "attached" });
      await click("切换到白色");
      await page.locator("html:not(.dark)").waitFor({ state: "attached" });
      await click("切换到黑色");
      await page.emulateMedia({ colorScheme: "light" });
      await click("设置");
      await click("诊断工具");
      const target = page.locator("[name=diagnosticProfile]");
      const selected = await target
        .locator("option")
        .filter({ hasText: "Staging" })
        .getAttribute("value");
      const other = await target
        .locator("option")
        .filter({ hasText: "Mobile QA" })
        .getAttribute("value");
      await target.selectOption(selected!);
      if (process.env.TEST_ENGINES?.includes("fingerprint-chromium")) {
        await click("执行自检");
        await page.locator(".diagSummary h4").waitFor({ timeout: 15000 });
        expect(await page.locator(".diagSummary h4").innerText()).toContain(
          "Staging",
        );
        await page.locator(".diagSummary summary").click();
        expect(
          JSON.parse(await page.locator(".diagSummary pre").innerText())
            .profile,
        ).toBe("Staging");
        await page
          .locator("nav .chosen time")
          .waitFor({ state: "attached", timeout: 4500 });
        expect(await page.locator("nav .chosen time").textContent()).toContain(
          "上次使用",
        );
      }
      await target.selectOption(other!);
      expect(await page.locator(".diagSummary").count()).toBe(0);
      expect(await name.inputValue()).toBe("Staging");
      await click("关闭设置");
      if (process.env.TEST_ENGINES?.includes("fingerprint-chromium")) {
        await click("关闭");
        await page.getByRole("button", { name: "打开浏览器" }).waitFor();
      }
      await click("设置");
      await click("关于我们");
      expect(await page.locator(".appUpdates").innerText()).not.toContain(
        "支持的开源内核",
      );
      expect(await page.locator(".appUpdates a").count()).toBe(3);
      expect(await page.locator(".appUpdates").innerText()).not.toContain(
        "更新源",
      );
      const toast = page.locator('div[role="status"][popover]:popover-open');
      let result = "failed";
      await page.route("**/updates/latest", (route) =>
        result === "failed"
          ? route.fulfill({ status: 502 })
          : route.fulfill({
              json: { tag: "v9.9.9", available: result === "new" },
            }),
      );
      await click("检查更新");
      await toast.filter({ hasText: "检查更新失败" }).waitFor();
      result = "current";
      await click("检查更新");
      await toast.filter({ hasText: /当前已是最新版本 v[0-9]+/ }).waitFor();
      result = "new";
      await click("检查更新");
      await toast.filter({ hasText: "发现新版本 v9.9.9" }).waitFor();
      const update = page.getByRole("button", { name: "立即更新" });
      expect(await update.getAttribute("href")).toBe(
        "https://github.com/tmkook/veil/releases/tag/v9.9.9",
      );
      expect(await page.locator(".appUpdates").innerText()).not.toContain(
        "发现新版本",
      );
      await click("通用设置");
      await click("关于我们");
      await update.waitFor();
      await click("通用设置");
      expect(
        await page
          .locator(".preferences select")
          .evaluateAll((nodes) => nodes.map((node) => node.id)),
      ).toEqual([
        "pref-mode",
        "pref-theme",
        "pref-lang",
        "pref-accelerator",
        "pref-login",
      ]);
      const accelerator = page.getByLabel("下载加速", { exact: true });
      expect(await accelerator.inputValue()).toBe("");
      expect(await accelerator.locator("option").allTextContents()).toEqual([
        "不加速",
        "https://ghproxy.net/",
        "https://gh-proxy.com/",
        "https://ghfast.top/",
        "https://moeyy.cn/gh-proxy/",
      ]);
      for (const value of ["https://moeyy.cn/gh-proxy/", ""]) {
        const saved = page.waitForResponse("**/settings/download-accelerator");
        await accelerator.selectOption(value);
        expect((await (await saved).json()).accelerator).toBe(value);
        expect(
          await page.evaluate(
            async () => (await (await fetch("/api")).json()).accelerator,
          ),
        ).toBe(value);
        await click("内核管理");
        expect(await accelerator.count()).toBe(0);
        await click("通用设置");
        expect(await accelerator.inputValue()).toBe(value);
      }

      await page.locator("#pref-mode").selectOption("light");
      await page.locator("#pref-mode").selectOption("system");
      await page.locator("html:not(.dark)").waitFor({ state: "attached" });
      expect(await page.locator("#pref-mode").inputValue()).toBe("system");
      if (process.env.UI_PREVIEW) {
        await page.evaluate(() =>
          Promise.all(
            document.getAnimations().map((a) => a.finished.catch(() => {})),
          ),
        );
        await page.screenshot({ path: "/private/tmp/studio-settings.png" });
      }
      await page.locator("[aria-label=Language]").selectOption("en");
      await page.locator("[aria-label=Theme]").selectOption("jade");
      await page.locator("#pref-mode").selectOption("dark");
      await page.locator("html.dark").waitFor({ state: "attached" });
      await page.reload();
      await page
        .locator("html.dark[data-theme=jade]")
        .waitFor({ state: "attached" });
      if (process.env.UI_PREVIEW)
        await page.screenshot({ path: "/private/tmp/studio-dark.png" });
      await click("Staging");
      expect(await types.allTextContents()).toEqual([
        "Windows",
        "MacBook",
        "iPhone",
        "Android",
        "Tablet",
      ]);
      expect(await types.nth(2).getAttribute("aria-pressed")).toBe("true");
      expect(await model.inputValue()).toBe("ip13");
      expect(await ua.inputValue()).toBe("Studio QA/2");
      expect(await preview.inputValue()).toBe("Studio QA/2");
      expect(await page.locator("[name=geoPermission]").inputValue()).toBe(
        "allow",
      );
      expect(await page.locator("[name=coordinates]").inputValue()).toBe(
        "31.2304,121.4737",
      );
      expect(await page.locator("[name=accuracy]").inputValue()).toBe("15");
      expect(await page.locator("[name=screenHeight]").inputValue()).toBe(
        "900",
      );
      expect(await page.locator("[name=contrast]").inputValue()).toBe("more");
      expect(await page.locator("[name=cores]").inputValue()).toBe("7");
      expect(await page.locator("[name=memory]").inputValue()).toBe("2");
      expect(await page.locator("[name=audio]").inputValue()).toBe("44100");
      await click("Delete");
      await page.waitForFunction(
        () => document.querySelectorAll("nav button").length === 1,
      );
      await click("New profile");
      await name.fill("Desktop QA");
      await model.selectOption("opt7020-i7");
      const monitor = page.locator("[name=monitor]");
      expect(await monitor.inputValue()).toBe("4K · 150%");
      expect(await page.locator("[name=cores]").inputValue()).toBe("28");
      await monitor.selectOption("UWQHD");
      expect(await page.locator("[name=screenWidth]").inputValue()).toBe(
        "3440",
      );
      await click("MacBook");
      await model.selectOption("imac-m4-4");
      expect(await monitor.count()).toBe(0);
      expect(await page.locator(".modelStats").innerText()).toContain(
        "2240 × 1260 · 2×",
      );
      await model.selectOption("mini-m4");
      await monitor.selectOption("5K · 200%");
      await model.selectOption("custom-MacBook");
      expect(await width.isVisible()).toBe(true);
      expect(await width.inputValue()).toBe("2048");
      await width.fill("1800");
      await page.locator("[name=cores]").fill("12");
      expect(await monitor.inputValue()).toBe("");
      await click("Save");
      await page
        .locator("nav .chosen")
        .filter({ hasText: "Desktop QA" })
        .waitFor();
      await page.reload();
      await click("Desktop QA");
      expect(await model.inputValue()).toBe("custom-MacBook");
      expect(await width.inputValue()).toBe("1800");
      expect(await page.locator("[name=cores]").inputValue()).toBe("12");
      expect(await page.locator("[name=screenWidth]").inputValue()).toBe(
        "2560",
      );
      await click("Windows");
      await model.selectOption("custom-Windows");
      expect(await width.inputValue()).toBe("1280");
      await click("Cancel");
      await page.setViewportSize({ width: 390, height: 844 });
      await click("Menu");
      await click("New profile");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await click("Cancel");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    } finally {
      await browser.close();
      proc.kill();
      await proc.exited;
      rmSync(dir, { recursive: true });
    }
  },
  45000,
);
