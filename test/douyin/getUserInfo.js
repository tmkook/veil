// @uuid douyin-get-user-info
// @name 抖音 · 获取登录信息
// @author Veil
// @version 0.0.1
// @description 读取当前窗口的抖音账号与余额，不返回 Cookie。
// @timeout 55000
const page = await launch({ closeAfter: true });
try {
  await page.goto("https://www.douyin.com/pay", {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  return await page.evaluate(async () => {
    if (location.origin !== "https://www.douyin.com")
      return { ok: false, reason: "请先在当前窗口登录抖音" };
    async function read(path) {
      try {
        const res = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(6000),
        });
        if (res.ok) return await res.json();
      } catch {}
      return null;
    }
    const expired = {
      ok: false,
      abnormalType: "authExpired",
      reason: "请先在当前窗口登录抖音",
    };
    const cache = await read(
      "/webcast/wallet_diamond_api/recharge_external_user_info_cache/list/?aid=1128&source=8&guide_source=pc_official_website",
    );
    if ([8, 20003].includes(Number(cache?.status_code))) return expired;
    const users = cache?.data?.user_info;
    let user =
      Number(cache?.status_code) === 0 &&
      Array.isArray(users) &&
      users.find(
        (u) => u?.is_current_user === true || u?.is_current_user === 1,
      );
    const id = (...ids) =>
      ids.find(
        (v) =>
          (typeof v === "string" || Number.isSafeInteger(v)) &&
          String(v).trim() &&
          !/^(0|null|undefined)$/.test(String(v)),
      );
    let externalId = id(
      user?.short_id,
      user?.sec_user_id,
      user?.id_str,
      user?.unique_id,
      user?.sec_uid,
      user?.uid,
      user?.id,
    );
    if (!externalId) {
      const self = await read(
        "/aweme/v1/web/user/profile/self/?device_platform=webapp&aid=6383",
      );
      if ([8, 20003].includes(Number(self?.status_code))) return expired;
      if (Number(self?.status_code) !== 0)
        return { ok: false, reason: "无法确认登录状态" };
      user = self.user;
      externalId = id(
        user?.unique_id,
        user?.short_id,
        user?.uid,
        user?.sec_uid,
      );
      if (!externalId || user.is_current_user === false) return expired;
    }
    const avatars = [
      user.avatar_url,
      user.avatar,
      user.avatar_thumb,
      user.avatar_medium,
      user.avatar_larger,
      user.avatarUrl,
    ];
    const avatarUrl =
      avatars
        .flatMap((a) => [a, a?.url, ...(a?.url_list || a?.urlList || [])])
        .find((v) => typeof v === "string" && /^(https?:)?\/\//.test(v)) || "";
    const wallet = await read("/webcast/wallet/info/?aid=1128");
    if ([8, 20003].includes(Number(wallet?.status_code))) return expired;
    const amount = wallet?.data?.diamond ?? wallet?.data?.money;
    return {
      ok: true,
      externalId: String(externalId),
      nickname:
        user.nick_name || user.nickname || user.nickName || String(externalId),
      avatarUrl: avatarUrl.replace(/^\/\//, "https://"),
      balance:
        Number(wallet?.status_code) === 0 &&
        amount != null &&
        Number.isFinite(Number(amount))
          ? Number(amount)
          : null,
      userAgent: navigator.userAgent,
    };
  });
} catch {
  return { ok: false, reason: "无法读取登录信息，请检查当前窗口和网络" };
}
