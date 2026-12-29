import type { Translate } from "./types";
export function errorMessage(code: string, t: Translate) {
  if (code.startsWith("entry-"))
    return (
      t("启动网址无效，请检查第 ", "Invalid start URL at position ") +
      code.slice(6)
    );
  if (code.startsWith("load-"))
    return (
      t("未能加载以下启动页，其余标签页已保留 ", "Unable to load these tabs ") +
      code.slice(5)
    );
  switch (code) {
    case "engine-missing":
      return t("请先安装所选内核。", "Install the selected engine first.");

    case "proxy-invalid":
      return t("请输入协议、主机和端口", "Enter protocol, host and port");
    case "script-metadata":
      return t(
        "检查 @uuid、@name、@version 和 @author，编辑时须保留原 UUID。",
        "Check metadata and keep the original UUID.",
      );
    case "script-duplicate":
      return t("脚本 UUID 或名称已存在", "Duplicate script UUID or name");
    case "script-approval-required":
      return t(
        "请在自动脚本设置中审核并重新保存脚本，再执行。",
        "Review and save this script again before running it.",
      );
    case "script-size":
      return t(
        "请选择非空且不超过 512 KiB 的文件",
        "Choose a non-empty file up to 512 KiB",
      );
    case "script-source":
      return t(
        "请输入本机 .js 绝对路径或 HTTPS 地址",
        "Enter an absolute .js path or HTTPS URL",
      );
    case "script-missing":
      return t("脚本已删除，请刷新。", "Script missing. Refresh this page.");
    case "script-failed":
      return t(
        "运行失败，请检查脚本、页面和内核状态。",
        "Run failed. Check the script, page and browser.",
      );
    case "script-target":
      return t(
        "请检查所选窗口和已注册的脚本",
        "Check the selected profile and registered script",
      );
    case "script-fields":
      return t(
        "请检查 @inputs / @schema 定义和参数约束",
        "Check @inputs / @schema definitions and parameter constraints",
      );
    case "script-syntax":
      return t(
        "脚本语法错误，请使用 JavaScript 异步函数体",
        "Invalid JavaScript async function body",
      );
    case "script-changed":
      return t(
        "脚本已变化，请刷新确认",
        "Script changed. Reload to review it.",
      );
    case "script-timeout":
      return t(
        "脚本执行超时，请检查页面状态或调大 @timeout",
        "Script timed out. Check page state or increase @timeout.",
      );
    case "script-headless-active":
      return t(
        "当前窗口已打开，无头运行需先关闭窗口。",
        "Profile is open. Close it first to run headless.",
      );
    case "script-result-size":
      return t(
        "脚本返回结果超过 256 KiB 上限",
        "Script return payload exceeds 256 KiB limit",
      );
    default:
      return t(
        "读取失败，请检查路径、地址和文件权限",
        "Import failed. Check the path, URL and permissions.",
      );
  }
}
