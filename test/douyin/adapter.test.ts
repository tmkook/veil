import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import {
  compileScript,
  importScript,
  normalizeScriptParams,
} from "@/automation/scripts";

async function load(name: string) {
  const script = await importScript(import.meta.dir + "/" + name + ".js");
  return { run: compileScript(script.code), fields: script.fields };
}
test("三个抖音脚本可单独导入，默认预览且金额必须为正整数分", async () => {
  const { fields } = await load("createOrder");
  expect(normalizeScriptParams(fields, { price: 100 }, false)).toEqual({
    price: 100,
    ptcode: "cashier",
    submit: false,
  });
  for (const price of [0, -1, 1.23])
    expect(() => normalizeScriptParams(fields, { price }, false)).toThrow();
  expect(Object.keys((await load("queryOrder")).fields)).toEqual([
    "tradeNo",
    "amount",
  ]);
  expect((await load("getUserInfo")).fields).toEqual({});
});

test.skipIf(!process.env.TEST_CHROME)(
  "隔离模拟抖音登录、DOM 建单、选渠道和查单，全程拦截请求",
  async () => {
    const browser = await chromium.launch({ channel: "chrome" });
    try {
      const page = await browser.newPage({ serviceWorkers: "block" });
      const launch = async () => page;
      const orderId = "1234567890123456789";
      let count = 0;
      let status = 0;
      let code = 0;
      let channel = "cashier";
      let loggedIn = true;
      let mobile = false;
      let confirmed = 0;
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (mobile && url.pathname === "/pay")
          return route.fulfill({
            contentType: "text/html",
            body: `<meta charset=utf-8>
        <button onclick="pad.hidden=false">自定义金额</button>
        <section id="pad" hidden>
          <div><div><span id="valueBox"></span>元</div><div><span>充值 230 钻</span></div></div>
          <div class="numbers-test">${"0123456789"
            .split("")
            .map(
              (d) =>
                `<button onclick="valueBox.textContent+='${d}'">${d}</button>`,
            )
            .join("")}</div>
          <button onclick="fetch('/webcast/wallet_api/diamond_buy_external_safe/',{method:'POST'}).then(r=>r.json()).then(()=>location.href='https://cashier.snssdk.com/cashdesk_pc')">确定</button>
        </section>`,
          });
        if (url.pathname === "/pay")
          return route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><meta charset=utf-8>
      <div>${loggedIn ? "抖音号：测试" : "登录抖音号"}</div>
      <button onclick="total.textContent='10.00'">10元</button>
      <button onclick="custom.hidden=false">自定义金额</button>
      <div id="custom" hidden><span><input id="amount" placeholder="输入充值金额"></span>
      <button onclick="total.textContent=amount.value; custom.hidden=true">确认</button></div>
      <div><span>应付金额：</span><span id="total">1.00</span>元</div>
      <button onclick="fetch('/webcast/wallet_api/diamond_buy_external_safe/',{method:'POST'}).then(()=>frame.src='https://cashier.snssdk.com/cashdesk_pc')">立即充值</button><iframe id="frame"></iframe>`,
          });
        if (url.pathname === "/cashdesk_pc")
          return route.fulfill({
            contentType: "text/html",
            body: mobile
              ? `<meta charset=utf-8>
              <button onclick="confirmOrder.hidden=false">支付宝</button>
              <button id="confirmOrder" hidden onclick="fetch('/gateway-cashier/tp.cashier.trade_confirm',{method:'POST'})">确认订单</button>
              <button onclick="fetch('/forbidden')">确认付款</button>`
              : `<meta charset=utf-8><button onclick="fetch('/gateway-cashier/tp.cashier.trade_confirm',{method:'POST'})">微信支付</button>`,
          });
        if (url.pathname.endsWith("trade_confirm")) {
          confirmed++;
          return route.fulfill({
            json: {
              code: "CA0000",
              data: {
                pay_params: {
                  data: mobile
                    ? { alipay_url: "https://m.alipay.com/confirmed" }
                    : { mweb_url: "https://wx.tenpay.com/test" },
                },
              },
            },
          });
        }
        if (url.pathname.includes("user_info_cache"))
          return route.fulfill({
            json: {
              status_code: loggedIn ? 0 : 8,
              data: {
                user_info: [
                  { short_id: "wrong" },
                  { is_current_user: true, short_id: "123", nick_name: "test" },
                ],
              },
            },
          });
        if (url.pathname.includes("wallet/info"))
          return route.fulfill({
            json: { status_code: 0, data: { diamond: 7 } },
          });
        if (url.pathname.includes("diamond_buy_external_safe")) {
          count++;
          const params =
            channel === "alipay"
              ? { alipay_url: "https://m.alipay.com/test" }
              : { cashdesk_url: "https://cashier.snssdk.com/cashdesk_pc" };
          return route.fulfill({
            contentType: "application/json",
            body: `{"status_code":${code},"data":{"order_id":${orderId},"params":${JSON.stringify(params)}}}`,
          });
        }
        if (url.pathname.includes("query_order"))
          return route.fulfill({
            json: {
              status_code: 0,
              data: { order_id: orderId, money: 235, status },
            },
          });
        return route.abort();
      });
      const info = (await load("getUserInfo")).run;
      const create = (await load("createOrder")).run;
      const query = (await load("queryOrder")).run;
      expect(await info(launch, {})).toMatchObject({
        ok: true,
        externalId: "123",
        balance: 7,
      });
      expect(
        await create(launch, { price: 1000, ptcode: "wechat", submit: false }),
      ).toMatchObject({ preview: true });
      loggedIn = false;
      expect(await info(launch, {})).toMatchObject({
        ok: false,
        abnormalType: "authExpired",
      });
      expect(
        await create(launch, { price: 235, ptcode: "cashier", submit: true }),
      ).toMatchObject({ ok: false, notStarted: true });
      expect(count).toBe(0);
      loggedIn = true;
      for (const [ptcode, payUrl] of [
        ["cashier", "https://cashier.snssdk.com/cashdesk_pc"],
        ["alipay", "https://m.alipay.com/test"],
        ["wechat", "https://wx.tenpay.com/test"],
      ]) {
        channel = ptcode;
        expect(
          await create(launch, { price: 235, ptcode, submit: true }),
        ).toMatchObject({ ok: true, orderId, channelConfirmed: true, payUrl });
      }
      mobile = true;
      channel = "alipay-h5";
      expect(
        await create(launch, { price: 235, ptcode: "alipay", submit: true }),
      ).toMatchObject({ ok: false, notStarted: true });
      expect(
        await create(launch, { price: 2300, ptcode: "alipay", submit: false }),
      ).toMatchObject({ preview: true, platform: "H5" });
      expect(count).toBe(3);
      expect(
        await create(launch, { price: 2300, ptcode: "alipay", submit: true }),
      ).toMatchObject({
        ok: true,
        orderId,
        platform: "H5",
        channelConfirmed: true,
        payUrl: "https://m.alipay.com/confirmed",
      });
      expect(confirmed).toBe(2);
      mobile = false;
      code = 4005177;
      expect(
        await create(launch, { price: 235, ptcode: "cashier", submit: true }),
      ).toMatchObject({ ok: false, abnormalType: "needsVerify" });
      expect(count).toBe(5);
      const check = (amount: number) =>
        query(launch, { tradeNo: orderId, amount });
      expect(await check(235)).toMatchObject({ ok: true, paid: false });
      status = 1;
      expect(await check(235)).toMatchObject({ ok: true, paid: true, orderId });
      expect(await check(234)).toMatchObject({ ok: false, paid: false });
    } finally {
      await browser.close();
    }
  },
  65000,
);
