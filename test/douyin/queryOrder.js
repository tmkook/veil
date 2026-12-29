// @uuid douyin-query-order
// @name 抖音 · 查单
// @author Veil
// @version 0.0.1
// @description 使用建单返回的 orderId 和金额（分）查询订单，保留原始回执。
// @timeout 50000
// @inputs {"tradeNo":{"type":"string","title":"订单号（orderId）","required":true},"amount":{"type":"integer","title":"订单金额（分）","min":1,"required":true}}
const tradeNo = String(params.tradeNo || "").trim();
const { amount } = params;
const fail = (reason) => ({ ok: false, paid: false, reason });
if (!tradeNo || !Number.isSafeInteger(amount) || amount < 1)
  return fail("请填写订单号和正整数金额（分）");
const page = await launch({ closeAfter: true });
try {
  await page.goto("https://www.douyin.com/pay", {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  const payTicket = await page.evaluate(async (orderId) => {
    if (location.origin !== "https://www.douyin.com") throw Error();
    const res = await fetch(
      "/webcast/wallet_api/query_order/?aid=1128&order_id=" +
        encodeURIComponent(orderId) +
        "&source=3",
      {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) throw Error();
    return res.text();
  }, tradeNo);
  const result = JSON.parse(
    payTicket.replace(/("order_id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'),
  );
  const { data, status_code: code } = result;
  if (![0, "0"].includes(code) || !data)
    return fail(
      data?.prompts || result.message || "查询失败，请确认订单号和登录状态",
    );
  if (data.order_id != null && String(data.order_id) !== tradeNo)
    return fail("返回订单号不匹配");
  if (Number(data.money) !== amount) return fail("订单金额不匹配");
  if (![0, 1, "0", "1"].includes(data.status)) return fail("未知订单状态");
  return {
    ok: true,
    paid: Number(data.status) === 1,
    orderId: tradeNo,
    amount,
    payTicket,
  };
} catch {
  return fail("未能确认订单状态，请检查网络和登录状态");
}
