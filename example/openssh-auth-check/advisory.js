"use strict";
const { discover } = require("./discovery");
const { collectInputs } = require("./inputs");

function parseVersion(value) {
  if (typeof value !== "string") return null;
  const clean = value.trim().replace(/^v(?=\d)/i, "").replace(/-(?:lts|stable)$/i, "").replace(/^(\d+\.\d+)p(\d+)$/, "$1.$2");
  if (!/^\d{1,5}(?:\.\d{1,5}){0,7}$/.test(clean)) return null;
  return clean.split(".").map(Number);
}
function compareVersions(a, b) {
  const left = parseVersion(a), right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < Math.max(left.length, right.length); i++) { const diff = (left[i] || 0) - (right[i] || 0); if (diff) return Math.sign(diff); }
  return 0;
}
function inRange(version, range) {
  if (!parseVersion(version)) return null;
  if (range.from && compareVersions(version, range.from) < 0) return false;
  if (range.fixed && compareVersions(version, range.fixed) >= 0) return false;
  if (range.through && compareVersions(version, range.through) > 0) return false;
  return true;
}

async function assessAdvisory(target, scheme, { inputs = {}, phase = () => {}, log = () => {}, signal, cache }) {
  if (signal?.aborted) return { status: "unknown", summary: "检测已取消。", evidence: {} };
  const options = scheme.options;
  phase(0, "running", options.discovery ? "先自动读取公开产品 / 版本信息，不发送登录凭据。" : "读取用户提供的产品信息。");
  const reportedInputs = { ...inputs };
  const automatic = inputs.installed === "no" ? { attempted: false, reason: "用户声明未安装，跳过网络采集", attempts: [] } : await discover(target, scheme, { inputs, signal, log, cache });
  const conflict = automatic.version && inputs.productVersion && compareVersions(automatic.version, inputs.productVersion) !== 0;
  inputs = { ...inputs };
  if (automatic.identified && (!inputs.installed || inputs.installed === "unknown")) inputs.installed = "yes";
  if (automatic.version && !inputs.productVersion) inputs.productVersion = automatic.version;
  const checked = collectInputs(scheme, inputs, target);
  const evidence = { method: options.discovery ? "automatic-first-advisory-assessment" : "user-supplied-advisory-assessment", product: options.product, cve: scheme.collection?.cve, automatic, reportedInputs, effectiveInputs: inputs, versionSource: automatic.version && !reportedInputs.productVersion ? "external-response" : "user-supplied", affected: options.affected, fixed: options.fixed, sourceRefs: scheme.sources, exploitTested: false, remoteRootVerified: false };
  const output = value => ({ ...value, inputErrors: checked.errors, resolvedInputs: inputs });
  if (options.discovery && inputs.servicePort && !automatic.attempted) return { ...output({ status: "needs_input", summary: automatic.reason, evidence }), inputErrors: [{ field: "servicePort", message: automatic.reason }] };
  phase(0, "done", automatic.version ? `自动获取运行版本 ${automatic.version}，已记录响应来源。` : automatic.identified ? "已识别产品，但未获取可比较版本；请补充缺失信息。" : "公开响应不足以确认产品或版本；需补充信息，不判为安全。");
  if (inputs.installed === "no") {
    phase(1, "done", "用户声明目标未安装该产品。"); phase(2, "done", "按自报信息不适用。"); phase(3, "done", "已记录声明与判定限制。");
    return output({ status: "not_applicable", summary: "依据用户声明，目标未安装此产品；未从远程验证产品清单。", evidence });
  }
  phase(1, "running", "按官方公告核对所填版本及受影响分支。");
  if (inputs.installed !== "yes" || !inputs.productVersion || checked.errors.length) {
    phase(1, "unknown", "尚未确认是否安装目标产品。");
    const errors = checked.errors.length ? checked.errors : [{ field: inputs.installed !== "yes" ? "installed" : "productVersion", message: inputs.installed !== "yes" ? "公开响应无法确认安装情况，请确认目标是否运行该产品。" : "未获取运行版本，请按本地只读指引补充。" }];
    phase(1, "needs_input", errors.map(item => item.message).join("；"));
    return { ...output({ status: "needs_input", summary: "已尝试自动采集，仍缺少必要信息；请只补充报告中列出的项目。", evidence }), inputErrors: errors };
  }
  let match = null;
  if (options.ranges?.length && parseVersion(inputs.productVersion)) match = options.ranges.some(range => inRange(inputs.productVersion, range));
  evidence.versionRangeMatch = match;
  phase(1, "done", match === null ? "版本采用厂商文字范围，需要结合下方公告核验。" : `数字版本范围匹配结果：${match ? "落入受影响区间" : "未落入所收录区间"}。`);
  phase(2, "running", "核对前提条件与补丁回移声明。");
  const reportedFixed = ["fixed", "backport"].includes(inputs.patchState);
  const preconditionsNo = inputs.preconditions === "no";
  let status = "unknown", summary;
  if (conflict) {
    evidence.versionConflict = { automatic: automatic.version, user: inputs.productVersion };
    status = "attention"; summary = "自动获取的版本与用户填写版本不一致，请核对代理、实例和实际运行进程，暂不判定修复通过。";
  } else if (reportedFixed) {
    status = "observed"; summary = "用户声明已安装修复或回移补丁。工具已记录声明，需要按厂商公告和运行版本复核；这不是远程验证通过。";
  } else if (preconditionsNo) {
    status = "not_applicable"; summary = "依据用户声明，当前未满足公告中的触发前提；请核对所有相关实例和配置。";
  } else if (match === true) {
    status = "attention"; summary = `${evidence.versionSource === "external-response" ? "自动获取的" : "所填"}版本 ${inputs.productVersion} 落入公告受影响区间，可能受影响。请核对前提及发行版补丁；未执行漏洞利用。`;
  } else if (automatic.profile === "sqlserver" && evidence.versionSource === "external-response") {
    status = "attention"; summary = "已通过无登录 TDS PRELOGIN 获取 SQL Server Build。此标识不能证明完整补丁修订号和 GDR / CU 状态；请按本地只读查询指引复核，不判定已修复。";
  } else if (match === false && options.rangesComplete === true) {
    status = "clear"; summary = "本次采集 / 填写的数字版本未落入收录的完整受影响范围；仅为版本层核验，不代表全部配置安全或利用验证。";
  } else if (match === false && evidence.versionSource === "external-response") {
    status = "observed"; summary = `自动获取版本 ${inputs.productVersion}，未落入本方案收录的受影响区间；收录范围可能不完整，请核对厂商分支与补丁，不作为全面安全结论。`;
  } else if (inputs.vendorAssessment === "affected") {
    status = "attention"; summary = "用户按厂商公告判断可能受影响，已记录其依据；工具未独立验证利用。";
  } else if (inputs.vendorAssessment === "not-affected") {
    status = "observed"; summary = "用户按厂商公告声明不受影响，已记录输入；复杂版本、部署与补丁状态仍需人工核实。";
  } else summary = "版本、补丁分支或前提条件不足以自动判定。请按官方公告完成输入区的人工核验，不将此结果视为安全。";
  phase(2, "done", "已核对可用声明；自报信息不能证明代码执行或 root 权限。", { preconditions: inputs.preconditions || "unknown", patchState: inputs.patchState || "unknown" });
  phase(3, "done", "已生成适用性结论、来源与人工修复步骤。");
  log(status === "unknown" || status === "attention" ? "warn" : "info", summary, { assessment: "applicability-only", versionRangeMatch: match });
  return output({ status, summary, evidence });
}

module.exports = { parseVersion, compareVersions, inRange, assessAdvisory };
