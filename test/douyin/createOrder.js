// @uuid douyin-create-order
// @name 抖音 · 按金额和支付方式建单
// @author Veil
// @version 0.0.1
// @description 通过充值页 DOM 选金额，PC 和 H5 均使用自定义金额，默认仅预览。实际建单会创建待支付订单，不点击付款，不自动重试。
// @timeout 105000
// @inputs {"price":{"type":"integer","title":"充值金额（分）","min":1,"max":100000000,"required":true},"ptcode":{"type":"string","title":"支付方式","enum":["cashier","wechat","alipay"],"default":"cashier"},"submit":{"type":"boolean","title":"实际建单（关闭时仅预览）","default":false}}

const { price, ptcode, submit } = params;
const channels = {
  wechat: /^微信支付$/,
  alipay: /^支付宝(?:支付)?$/,
  cashier: null,
};
const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });
if (!Number.isSafeInteger(price) || price < 1 || price > 100000000)
  return fail("请填写有效的正整数金额（分）");
if (!Object.hasOwn(channels, ptcode)) return fail("不支持的支付方式");
const page = await launch({ closeAfter: false });
page.setDefaultTimeout(6000);
const yuan = (price / 100).toFixed(2).replace(/\.?0+$/, "");
const path = "/webcast/wallet_api/diamond_buy_external_safe";
const host = (url, domain) =>
  url.protocol === "https:" &&
  !url.username &&
  !url.password &&
  (url.hostname === domain || url.hostname.endsWith("." + domain));
const isPayPage = () =>
  /^https:\/\/www\.douyin\.com\/pay\/?(?:[?#]|$)/.test(page.url());
const login = page
  .getByText(/^(登录抖音号|请先登录|扫码登录|立即登录|充值需登录抖音账号)$/)
  .first();
const uncertain = () =>
  fail("建单结果未确认，请先核对站点订单，勿重复提交", {
    notStarted: false,
    unknown: true,
  });

function decode(value) {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
// 只将能确认归属的链接作为渠道结果，统一收银台单独返回。
function linkOf(raw, channel) {
  const outer = decode(raw),
    inner = decode(outer?.data);
  const fields = {
    wechat: ["mweb_url", "wx_url"],
    alipay: ["alipay_url"],
    cashier: ["cashdesk_url"],
  }[channel];
  const candidates = [...fields, "url", "h5_url", "cashdesk_url"].flatMap(
    (k) => [inner?.[k], outer?.[k]],
  );
  for (const value of [...candidates, inner, outer]) {
    if (typeof value !== "string") continue;
    try {
      const u = new URL(value);
      if (u.username || u.password) continue;
      if (channel === "cashier" && host(u, "snssdk.com")) return u.href;
      if (
        channel === "wechat" &&
        (host(u, "tenpay.com") ||
          host(u, "weixin.qq.com") ||
          u.protocol === "weixin:")
      )
        return u.href;
      if (
        channel === "alipay" &&
        (host(u, "alipay.com") || ["alipays:", "alipay:"].includes(u.protocol))
      )
        return u.href;
    } catch {}
  }
  return "";
}

// 只处理本次脚本页及其收银台弹窗，不操作其他标签页。
const popups = [];
page.on("popup", (child) => popups.push(child));
async function selectChannel() {
  for (let i = 0; i < 32; i++) {
    for (const tab of [page, ...popups]) {
      for (const frame of tab.frames()) {
        const u = new URL(frame.url() || "about:blank");
        if (
          !host(u, "snssdk.com") &&
          !(tab === page && frame === page.mainFrame() && isPayPage())
        )
          continue;
        const option = frame
          .getByText(channels[ptcode])
          .filter({ visible: true });
        if ((await option.count()) !== 1) continue;
        // 选中渠道可能直接触发确认。先挂监听，没有响应时才点明确的订单确认按钮。
        const confirmation = tab
          .waitForResponse(
            async (r) => {
              const url = new URL(r.url());
              if (
                !host(url, "snssdk.com") ||
                !url.pathname.includes(
                  "/gateway-cashier/tp.cashier.trade_confirm",
                ) ||
                r.request().method() !== "POST"
              )
                return false;
              const result = await r.json().catch(() => null);
              return (
                result?.code === "CA0000" &&
                !!linkOf(result.data?.pay_params?.data, ptcode)
              );
            },
            { timeout: 12000 },
          )
          .catch(() => null);
        await option.click({ timeout: 3500 });
        const confirm = frame
          .getByText(/^(确认订单|确认下单)$/)
          .filter({ visible: true });
        const step = await Promise.race([
          confirmation,
          confirm.waitFor({ timeout: 3500 }).then(
            () => "confirm",
            () => null,
          ),
        ]);
        if (step === "confirm" && !frame.isDetached()) {
          const current = new URL(frame.url());
          if (current.origin !== u.origin) return "";
          await confirm.click({ timeout: 3000 });
        }
        const result = await (await confirmation)?.json();
        return linkOf(result?.data?.pay_params?.data, ptcode);
      }
    }
    await Bun.sleep(250);
  }
  return "";
}

let clicked = false;
let created;
try {
  await page.goto("https://www.douyin.com/pay", {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  if (!isPayPage()) return fail("未进入抖音充值页，请检查登录状态");
  await page.getByText("自定义金额", { exact: true }).waitFor();
  if (submit === true && (await login.isVisible()))
    return fail("请先在当前窗口登录抖音", {
      abnormalType: "authExpired",
      notStarted: true,
    });
  await page.getByText("自定义金额", { exact: true }).click();
  const field = page.getByPlaceholder("输入充值金额", { exact: true });
  const pad = page
    .locator('[class*="numbers-"]')
    .filter({ has: page.getByText("0", { exact: true }) });
  await field.or(pad).first().waitFor();
  const mobile = await pad.isVisible();
  const platform = mobile ? "H5" : "PC";
  let button;
  let readPrice;
  if (mobile) {
    // H5 键盘上的确定可能直接开始建单。只输入整数元，绝不四舍五入。
    if (price % 100 !== 0)
      return fail("H5 自定义键盘仅支持整元，请使用 PC 或输入整元金额", {
        notStarted: true,
      });
    for (const digit of yuan)
      await pad.getByText(digit, { exact: true }).click();
    const amount = page.getByText(/^充值\s*[\d,.]+\s*钻$/).locator("../..");
    readPrice = async () => {
      const value = (await amount.innerText())
        .replace(/[\s,，]/g, "")
        .match(/^(\d+)元充值/);
      return value ? Number(value[1]) * 100 : null;
    };
    button = page.getByText("确定", { exact: true });
  } else {
    await field.fill(yuan);
    if ((await field.inputValue()) !== yuan)
      return fail("页面未接受输入金额", { notStarted: true });
    await field.locator("../..").getByText("确认", { exact: true }).click();
    await field.waitFor({ state: "hidden" });
    const total = page.getByText(/^应付金额\s*[:：]?$/).locator("..");
    readPrice = async () => {
      const text = (await total.innerText()).replace(/[\s,，]/g, "");
      const m = text.match(/^应付金额[:：]?[¥￥]?(\d+(?:\.\d{1,2})?)元$/);
      return m ? Math.round(Number(m[1]) * 100) : null;
    };
    button = page.getByText("立即充值", { exact: true });
  }
  for (let i = 0; i < 20 && (await readPrice()) !== price; i++)
    await page.waitForTimeout(100);
  if ((await readPrice()) !== price)
    return fail("页面金额不符，已停止", { notStarted: true });
  if (submit !== true)
    return {
      ok: true,
      preview: true,
      platform,
      price,
      yuan,
      ptcode,
      notStarted: true,
    };
  await button.click({ trial: true });
  if (
    !isPayPage() ||
    (await login.isVisible()) ||
    (await readPrice()) !== price
  )
    return fail("请核对登录状态和金额", { notStarted: true });
  // 先监听再点击。点击后超时也不重复触发，避免重复建单。
  const capture = page
    .waitForResponse(
      (res) => {
        const u = new URL(res.url());
        return (
          res.request().method() === "POST" &&
          host(u, "douyin.com") &&
          u.pathname.replace(/\/$/, "") === path
        );
      },
      { timeout: 25000 },
    )
    .then((response) => response.text())
    .catch(() => null);
  // H5 收银台跳转可能使 Playwright 来不及读完响应。只旁听当前页这一次建单，
  // 在页面处理结果前复制正文，不改请求、响应和支付参数。
  const binding = "veilOrder" + crypto.randomUUID().replaceAll("-", "");
  let receive;
  const copied = new Promise((resolve) => {
    receive = resolve;
  });
  await page.exposeBinding(binding, ({ frame }, text) => {
    if (frame === page.mainFrame() && isPayPage() && typeof text === "string")
      receive(text);
  });
  await page.evaluate(
    ({ path, binding }) => {
      const matches = (url) => {
        try {
          const u = new URL(url, location.href);
          return (
            u.protocol === "https:" &&
            /(^|\.)douyin\.com$/.test(u.hostname) &&
            u.pathname.replace(/\/$/, "") === path
          );
        } catch {
          return false;
        }
      };
      const original = window.fetch;
      const open = XMLHttpRequest.prototype.open;
      const save = (text) => window[binding](text).catch(() => {});
      async function wrapped(input, options) {
        const response = await original.call(this, input, options);
        if (
          (options?.method || input?.method || "GET").toUpperCase() ===
            "POST" &&
          matches(response.url)
        ) {
          try {
            await save(await response.clone().text());
          } catch {}
        }
        return response;
      }
      function watch(method, url, ...rest) {
        const result = open.call(this, method, url, ...rest);
        if (method.toUpperCase() === "POST" && matches(url)) {
          this.addEventListener("readystatechange", function onChange() {
            if (this.readyState !== 4) return;
            this.removeEventListener("readystatechange", onChange);
            if (!matches(this.responseURL)) return;
            if (!this.responseType || this.responseType === "text")
              void save(this.responseText);
            else if (this.responseType === "json")
              void save(JSON.stringify(this.response));
          });
        }
        return result;
      }
      window.fetch = wrapped;
      XMLHttpRequest.prototype.open = watch;
      window[binding + "Cleanup"] = () => {
        if (window.fetch === wrapped) window.fetch = original;
        if (XMLHttpRequest.prototype.open === watch)
          XMLHttpRequest.prototype.open = open;
        delete window[binding + "Cleanup"];
        delete window[binding];
      };
    },
    { path, binding },
  );
  let raw;
  try {
    clicked = true;
    await button.click();
    raw = await Promise.race([
      copied,
      capture.then(
        async (text) => text || Promise.race([copied, Bun.sleep(500)]),
      ),
    ]);
  } finally {
    await page
      .evaluate((name) => window[name + "Cleanup"]?.(), binding)
      .catch(() => {});
  }
  if (!raw) return uncertain();
  const payload = JSON.parse(
    raw.replace(/("order_id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'),
  );
  const data = payload.data ?? payload;
  const code =
    payload.status_code ?? data.status_code ?? payload.extra?.error_code ?? 0;
  if (![0, "0"].includes(code)) {
    const reason =
      data.prompts ||
      payload.extra?.prompt?.Prompt ||
      data.message ||
      payload.message ||
      "建单失败";
    const abnormalType = [8, 20003].includes(+code)
      ? "authExpired"
      : [-666666, 4005177, 4005178].includes(+code)
        ? "needsVerify"
        : [4005136, 4005436].includes(+code)
          ? "frequent"
          : "risk";
    return fail(reason, { code, abnormalType });
  }
  const orderId = String(data.order_id || payload.order_id || "").trim();
  if (!orderId) return uncertain();
  const payment = data.params ?? payload.params ?? data;
  const cashdeskUrl = linkOf(payment, "cashier");
  created = {
    orderId,
    platform,
    price,
    ptcode,
    payParams: JSON.stringify(data),
    cashdeskUrl,
  };
  let payUrl = linkOf(payment, ptcode);
  if (!payUrl && channels[ptcode]) {
    payUrl = await selectChannel();
  }
  if (payUrl) return { ok: true, ...created, payUrl, channelConfirmed: true };
} catch {
  if (!created)
    return clicked
      ? uncertain()
      : fail("充值页未就绪，请检查页面、登录状态及金额", { notStarted: true });
}
return {
  ok: true,
  ...created,
  channelConfirmed: false,
  pending: true,
  reason: "已建单，未确认所选支付链接，请在原页面核对，勿重复建单",
};
