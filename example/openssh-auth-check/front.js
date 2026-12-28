"use strict";

const $ = id => document.getElementById(id);
const statuses = { queued: "等待", running: "检测中", risk: "发现问题", attention: "需核对", unknown: "无法判断", clear: "本次未发现", observed: "已记录 / 识别", needs_input: "待补充信息", not_applicable: "不适用", cancelled: "已取消", completed: "已完成", failed: "失败" };
const stepNames = { pending: "待执行", running: "进行中", done: "已完成", skipped: "未执行", unknown: "无法确认", needs_input: "待补充信息" };
const categories = { cve: "CVE 检测", configuration: "配置检查", inventory: "服务识别" };
const severities = { critical: "严重", high: "高", medium: "中", low: "低", info: "信息", unrated: "未核定" };
let token, schemes = [], focusedId, currentReport, runningId, pollTimer;
const selected = new Set();
let schemeInputs = {};
const collapsedInputs = new Set();
const initializedInputs = new Set();

function inputValues(scheme) {
  const saved = Object.prototype.hasOwnProperty.call(schemeInputs, scheme.id) ? schemeInputs[scheme.id] : {}, result = {};
  for (const field of scheme.inputs || []) result[field.id] = field.targetKey ? $(field.targetKey === "username" ? "username" : "fingerprint").value : saved[field.id] ?? field.default ?? (field.type === "checkbox" ? false : "");
  return result;
}
function missingInputs(scheme) {
  const values = inputValues(scheme);
  return (scheme.inputs || []).filter(field => (field.required || field.requiredWhen && values[field.requiredWhen.field] === field.requiredWhen.equals) && (field.type === "checkbox" ? values[field.id] !== true : String(values[field.id] ?? "").trim() === ""));
}
function setupLibrary() {
  schemes.sort((a, b) => (b.collection?.published || "").localeCompare(a.collection?.published || "") || a.name.localeCompare(b.name));
  const previous = $("product-filter").value;
  $("product-filter").replaceChildren();
  const all = element("option", "全部产品"); all.value = "all"; $("product-filter").append(all);
  for (const product of [...new Set(schemes.map(item => item.collection?.product).filter(Boolean))].sort()) { const option = element("option", product); option.value = product; $("product-filter").append(option); }
  $("product-filter").value = [...$("product-filter").options].some(option => option.value === previous) ? previous : "all";
  const previousImpact = $("impact-filter").value;
  $("impact-filter").replaceChildren(); const anyImpact = element("option", "全部类型"); anyImpact.value = "all"; $("impact-filter").append(anyImpact);
  for (const impact of [...new Set(schemes.map(item => item.collection?.impact).filter(Boolean))].sort()) { const option = element("option", impact); option.value = impact; $("impact-filter").append(option); }
  $("impact-filter").value = [...$("impact-filter").options].some(option => option.value === previousImpact) ? previousImpact : "all";
  const yearFilter = $("year-filter"), oldYear = yearFilter.value;
  yearFilter.replaceChildren(); const anyYear = element("option", "全部年份"); anyYear.value = "all"; yearFilter.append(anyYear);
  for (const year of [...new Set(schemes.filter(item => item.collection).map(item => item.collection.cve.split("-")[1]))].sort().reverse()) { const option = element("option", year); option.value = year; yearFilter.append(option); }
  yearFilter.value = [...yearFilter.options].some(item => item.value === oldYear) ? oldYear : "all";
  const records = schemes.filter(item => item.collection), rce = records.filter(item => item.collection.group === "rce").length;
  $("library-summary").textContent = records.length ? `已收录 ${records.length} 个 CVE（近期 30 + 历史 18；2020–2025 每年 3 项）：远程代码执行 ${rce} 个 / 其他 ${records.length - rce} 个。核验截止 ${records.map(item => item.collection.verifiedAt).sort().at(-1)}；不保证覆盖全球最新全部漏洞。` : "外部协议检查与自定义方案。";
}
function visibleSchemes() {
  const search = $("scheme-search").value.trim().toLowerCase(), group = $("group-filter").value, severity = $("severity-filter").value, product = $("product-filter").value, impact = $("impact-filter").value, mode = $("mode-filter").value, year = $("year-filter").value, cohort = $("cohort-filter").value;
  return schemes.filter(scheme => (!search || [scheme.id, scheme.name, scheme.description, scheme.collection?.product, scheme.collection?.impact, ...(scheme.tags || [])].join(" ").toLowerCase().includes(search)) && (group === "all" || scheme.collection?.group === group || ["configuration", "inventory"].includes(group) && scheme.category === group) && (severity === "all" || scheme.severity === severity) && (product === "all" || scheme.collection?.product === product) && (impact === "all" || scheme.collection?.impact === impact) && (mode === "all" || (scheme.options.discovery ? "auto" : scheme.driver === "advisory-assessment" ? "input" : "external") === mode) && (year === "all" || scheme.collection?.cve.split("-")[1] === year) && (cohort === "all" || scheme.collection?.cohort === cohort));
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
async function api(route, body) {
  const response = await fetch(route, { method: body === undefined ? "GET" : "POST", headers: { "X-Tool-Token": token || "", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
function saveFile(data, filename, type = "application/json") {
  const url = URL.createObjectURL(new Blob([typeof data === "string" ? data : JSON.stringify(data, null, 2)], { type }));
  const link = element("a"); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function state() {
  const busy = Boolean(runningId);
  $("target-fields").disabled = busy || !token;
  $("cancel").hidden = !busy;
  for (const check of $("schemes").querySelectorAll("input")) check.disabled = busy;
  $("open-import").disabled = busy;
  $("import-scheme").disabled = busy;
  $("retest").disabled = busy || !currentReport?.finishedAt || !currentReport.results.some(item => item.scheme.id === focusedId);
  $("export").disabled = !currentReport;
  $("start").textContent = busy ? "检测进行中…" : "开始所选检测";
  $("start").disabled = busy || !token || !selected.size;
  $("select-visible").disabled = busy;
  $("clear-selection").disabled = busy;
  $("select-auto").disabled = busy;
  const missing = schemes.filter(scheme => selected.has(scheme.id) && missingInputs(scheme).length).length;
  const shown = new Set(visibleSchemes().map(scheme => scheme.id)), hidden = [...selected].filter(id => !shown.has(id)).length;
  $("selection-hint").textContent = `已勾选 ${selected.size} 项${hidden ? `（${hidden} 项在当前筛选之外）` : ""}${missing ? `，${missing} 项的信息尚未填写；支持自动采集的项目会先请求目标，获取不到再提示补充。` : "。"}`;
  for (const input of $("scheme-inputs").querySelectorAll("input, select, textarea")) input.disabled = busy;
  if ($("run-this")) $("run-this").disabled = busy || !token;
  const current = activeDetail().result;
  $("retest").textContent = current?.status === "needs_input" ? "补充信息后，重新核验此项" : "我已自行处理，复测此项";
}
function schemeRows() {
  $("schemes").replaceChildren();
  const results = currentReport?.results || [];
  // Keep the report snapshot viewable even when catalog has changed since the run.
  const visible = visibleSchemes();
  for (const item of results) if (!schemes.some(scheme => scheme.id === item.scheme.id)) visible.push(item.scheme);
  for (const scheme of visible) {
    const row = element("div", undefined, `scheme-row${scheme.id === focusedId ? " focused" : ""}`);
    const check = element("input"); check.type = "checkbox"; check.checked = selected.has(scheme.id); check.setAttribute("aria-label", `运行 ${scheme.name}`);
    check.addEventListener("change", () => { check.checked ? selected.add(scheme.id) : selected.delete(scheme.id); state(); });
    const body = element("div"), open = element("button", scheme.name, "scheme-open"); open.type = "button";
    open.addEventListener("click", () => { if (focusedId !== scheme.id) $("repair-note").value = ""; focusedId = scheme.id; schemeRows(); renderDetail(); });
    const meta = element("div", undefined, "scheme-meta");
    meta.append(element("span", categories[scheme.category]), element("span", `${severities[scheme.severity]} / v${scheme.version}`));
    if (scheme.collection) meta.append(element("span", scheme.collection.published));
    meta.append(element("span", scheme.options.discovery ? "先自动采集" : scheme.driver === "advisory-assessment" ? "信息核验" : scheme.driver === "openssh-long-password" ? "认证测试" : "外部检查"));
    const missing = missingInputs(scheme).length;
    if (missing) meta.append(element("span", scheme.options.discovery ? "缺失项先尝试自动获取" : `需填写 ${missing} 项`));
    const result = results.find(item => item.scheme.id === scheme.id);
    if (result) meta.append(element("span", statuses[result.status] || result.status));
    body.append(open, meta); row.append(check, body); $("schemes").append(row);
  }
  if (!visible.length) $("schemes").append(element("p", "没有匹配方案，请调整筛选条件。", "hint"));
  $("scheme-count").textContent = `${visible.length} / ${schemes.length}`;
  state();
}
function activeDetail() {
  const result = currentReport?.results.find(item => item.scheme.id === focusedId);
  return { result, scheme: result?.scheme || schemes.find(item => item.id === focusedId) };
}
function renderInputs(scheme, result) {
  const fields = scheme.inputs || [], values = inputValues(scheme);
  if (!initializedInputs.has(scheme.id)) { initializedInputs.add(scheme.id); if (scheme.options.discovery) collapsedInputs.add(scheme.id); }
  if (result?.status === "needs_input") collapsedInputs.delete(scheme.id);
  $("scheme-input-panel").hidden = !fields.length;
  if (!$("scheme-input-tools")) {
    const actions = element("div", undefined, "header-actions filter-actions"); actions.id = "scheme-input-tools";
    const toggle = element("button", "收起输入", "secondary"); toggle.type = "button"; toggle.id = "toggle-inputs";
    const run = element("button", "核验此方案"); run.type = "button"; run.id = "run-this";
    toggle.addEventListener("click", () => { collapsedInputs.has(focusedId) ? collapsedInputs.delete(focusedId) : collapsedInputs.add(focusedId); $("scheme-inputs").hidden = collapsedInputs.has(focusedId); toggle.textContent = collapsedInputs.has(focusedId) ? "展开输入" : "收起输入"; });
    run.addEventListener("click", () => { const previous = currentReport?.finishedAt && currentReport.results.some(item => item.scheme.id === focusedId); startScan(Boolean(previous), [focusedId], "information-update"); });
    actions.append(toggle, run); $("scheme-input-panel").append(actions);
  }
  $("scheme-inputs").hidden = collapsedInputs.has(scheme.id);
  $("toggle-inputs").textContent = collapsedInputs.has(scheme.id) ? "展开输入" : "收起输入";
  $("run-this").textContent = result?.status === "needs_input" ? "补充信息后继续检测" : scheme.options.discovery ? "先自动检测此方案" : "核验此方案";
  $("scheme-inputs").replaceChildren();
  for (const field of fields) {
    const block = element("div", undefined, "input-field"), label = element("label", field.label), id = `scheme-${scheme.id}-${field.id}`;
    label.htmlFor = id;
    if (result?.inputErrors?.some(error => error.field === field.id)) block.classList.add("missing-field");
    if (result?.resolvedInputs?.[field.id] && !values[field.id]) block.append(element("p", `本次已获取：${result.resolvedInputs[field.id]}（来源见测试证据，无需重复填写）`, "input-help"));
    if (field.required || field.requiredWhen) label.append(element("span", field.requiredWhen ? "满足条件时必填" : "必填", "required-mark"));
    const input = element(field.type === "textarea" ? "textarea" : field.type === "select" ? "select" : "input"); input.id = id;
    if (field.type === "select") {
      const empty = element("option", "请选择"); empty.value = ""; input.append(empty);
      for (const choice of field.choices) { const option = element("option", choice.label); option.value = choice.value; input.append(option); }
      input.value = values[field.id];
    } else if (field.type === "checkbox") { input.type = "checkbox"; input.checked = values[field.id] === true; label.className = "checkline"; }
    else { if (input.tagName === "INPUT") input.type = field.type === "number" ? "number" : "text"; input.value = values[field.id]; input.maxLength = field.maxLength || 1000; input.placeholder = field.placeholder || ""; input.autocomplete = "off"; input.spellcheck = false; }
    const changed = () => {
      const value = field.type === "checkbox" ? input.checked : input.value;
      if (field.targetKey) $(field.targetKey === "username" ? "username" : "fingerprint").value = value;
      else { if (!Object.prototype.hasOwnProperty.call(schemeInputs, scheme.id)) schemeInputs[scheme.id] = {}; schemeInputs[scheme.id][field.id] = value; }
      const missing = missingInputs(scheme);
      $("input-state").textContent = scheme.options.discovery && !result ? "先自动检测" : result?.status === "needs_input" ? `待补充 ${result.inputErrors?.length || missing.length} 项` : result?.evidence?.automatic?.version ? `已获取版本 ${result.evidence.automatic.version}` : missing.length ? `可补充 ${missing.length} 项` : "可用于下一次检测";
      $("input-state").dataset.status = missing.length ? "needs_input" : "preview";
      state();
    };
    input.addEventListener(field.type === "select" || field.type === "checkbox" ? "change" : "input", changed);
    block.append(label, input);
    if (field.help) block.append(element("p", field.help, "input-help"));
    if (field.acquisition) {
      const details = element("details"), summary = element("summary", "如何获取这项信息（用户自行操作）"); details.append(summary);
      for (const system of ["linux", "windows"]) for (const step of field.acquisition[system] || []) {
        details.append(element("p", `${system === "linux" ? "Linux / 设备" : "Windows"}：${step.detail}`));
        if (step.command) details.append(element("pre", step.command));
      }
      block.append(details);
    }
    $("scheme-inputs").append(block);
  }
  const missing = missingInputs(scheme);
  $("input-state").textContent = scheme.options.discovery && !result ? "先自动检测" : result?.status === "needs_input" ? `待补充 ${result.inputErrors?.length || missing.length} 项` : result?.evidence?.automatic?.version ? `已获取版本 ${result.evidence.automatic.version}` : missing.length ? `可补充 ${missing.length} 项` : "可用于下一次检测";
  $("input-state").dataset.status = missing.length ? "needs_input" : "preview";
  $("input-errors").textContent = result?.inputErrors?.length ? `原报告待补充：${result.inputErrors.map(item => item.message).join("；")}。补充后可复测此项。` : "";
}
function renderFix(scheme) {
  if (!scheme) return;
  $("fix-summary").textContent = scheme.remediation.summary;
  $("fix-steps").replaceChildren();
  const steps = scheme.remediation[$("fix-platform").value];
  if (!steps.length) $("fix-steps").append(element("p", "此方案未提供该系统的专用步骤，请根据官方公告与实际部署处理。", "hint"));
  for (const [index, item] of steps.entries()) {
    const block = element("div", undefined, "fix-step");
    block.append(element("h3", `${index + 1}. ${item.title}`), element("p", item.detail));
    if (item.command) {
      const pre = element("pre", item.command), copy = element("button", "复制命令 / 配置片段", "secondary copy"); copy.type = "button";
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(item.command); copy.textContent = "已复制，请在可信终端自行核对执行"; }
        catch { copy.textContent = "请手动选中复制"; }
      });
      block.append(pre, copy);
    }
    $("fix-steps").append(block);
  }
  $("fix-risks").replaceChildren(...scheme.remediation.risks.map(text => element("li", text)));
  $("fix-verification").textContent = scheme.remediation.verification;
}
function relevantLogs() { return (currentReport?.logs || []).filter(item => !item.schemeId || item.schemeId === focusedId); }
function renderDetail() {
  const { result, scheme } = activeDetail();
  if (!scheme) return;
  $("detail-title").textContent = scheme.name;
  $("detail-description").textContent = `${categories[scheme.category]} · ${severities[scheme.severity]}等级 · ${scheme.description}`;
  $("advisory-meta").hidden = !scheme.collection;
  if (scheme.collection) { const item = scheme.collection; $("advisory-meta").textContent = `${item.cve} · ${item.product} · ${item.impact} · 公开 ${item.published} · 核验 ${item.verifiedAt}。认证前提：${item.requiresAuthentication}。${item.rootClaim ? "厂商明确描述 root 权限影响，但本工具不验证取得 root。" : "不将远程代码执行等同于取得 root。"} 检测方式：${scheme.options.discovery ? "先自动采集公开信息，缺失再补充；公告适用性核验（无利用验证）" : scheme.driver === "advisory-assessment" ? "用户信息 + 公告适用性核验（无利用验证）" : "随机认证响应测试"}`; }
  $("detail-badge").textContent = result ? statuses[result.status] : "方案预览";
  $("detail-badge").dataset.status = result?.status || "preview";
  $("finding").hidden = !result;
  $("finding").textContent = result?.summary || "";
  $("comparison").hidden = !result?.previousStatus;
  $("comparison").textContent = result?.previousStatus ? `原报告：${statuses[result.previousStatus]} → 本次：${statuses[result.status]}。仅比较本次规则结果，不代表工具执行过修复。${currentReport.baseline?.inputChanges?.[scheme.id]?.length ? ` 前后输入有变化（${currentReport.baseline.inputChanges[scheme.id].join("、")}），请核对版本与测试范围。` : ""}` : "";
  renderInputs(scheme, result);
  $("flow").replaceChildren();
  const flow = result?.steps || scheme.flow.map(title => ({ title, status: "pending" }));
  for (const [index, step] of flow.entries()) {
    const li = element("li"), body = element("div", undefined, "step-body");
    body.append(element("strong", step.title));
    if (step.detail) body.append(element("p", `${step.detail}${Number.isFinite(step.durationMs) ? ` · ${step.durationMs} ms` : ""}`));
    li.append(element("span", String(index + 1), "step-number"), body, element("span", stepNames[step.status] || step.status, "step-state"));
    $("flow").append(li);
  }
  $("evidence").textContent = result?.evidence ? JSON.stringify(result.evidence, null, 2) : "运行检测后显示证据。连接异常、取消和未执行都不能判定安全。";
  $("limitations").replaceChildren(...scheme.limitations.map(text => element("li", text)));
  $("sources").replaceChildren();
  for (const [index, url] of scheme.sources.entries()) {
    const link = element("a", `参考来源 ${index + 1}`); link.href = url; link.target = "_blank"; link.rel = "noreferrer"; $("sources").append(link);
  }
  const logs = relevantLogs();
  $("logs").textContent = logs.length ? logs.map(item => `[${new Date(item.at).toLocaleTimeString()}] ${item.level.toUpperCase()} ${item.message}${item.details ? `\n${JSON.stringify(item.details, null, 2)}` : ""}`).join("\n\n") : "尚无检测日志。";
  renderFix(scheme); state();
}
function renderReport(report) {
  currentReport = report;
  $("report-label").textContent = `${report.baseline ? report.baseline.reason === "information-update" ? "信息补充 / 更新后核验" : "修复后复测" : "检测报告"} · ${statuses[report.status] || report.status}`;
  $("report-title").textContent = report.target.host;
  $("report-description").textContent = `SSH ${report.target.sshPort} / ${report.target.webProtocol.toUpperCase()} ${report.target.webPort} · ${new Date(report.startedAt).toLocaleString()} · ${report.results.length} 个方案${report.repairNote ? ` · 修复记录：${report.repairNote}` : ""}`;
  const counts = report.results.reduce((value, item) => { value[item.status] = (value[item.status] || 0) + 1; return value; }, {});
  $("counts").replaceChildren();
  for (const key of ["risk", "attention", "needs_input", "unknown", "clear", "observed", "running"]) {
    if (!counts[key] && key !== "risk") continue;
    const box = element("div", undefined, `count ${key}`); box.append(element("strong", String(counts[key] || 0)), element("span", statuses[key])); $("counts").append(box);
  }
  if (!report.results.some(item => item.scheme.id === focusedId)) focusedId = report.results[0]?.scheme.id;
  schemeRows(); renderDetail();
}
function formTarget() {
  return { host: $("host").value, platform: $("platform").value, sshPort: Number($("ssh-port").value), webPort: Number($("web-port").value), webProtocol: $("web-protocol").value, timeoutSeconds: Number($("timeout").value), username: $("username").value, expectedFingerprint: $("fingerprint").value };
}
function fillTarget(target) {
  $("host").value = target.host; $("platform").value = target.platform;
  $("ssh-port").value = target.sshPort; $("web-port").value = target.webPort; $("web-protocol").value = target.webProtocol;
  $("timeout").value = target.timeoutSeconds; $("username").value = target.username; $("fingerprint").value = target.expectedFingerprint;
}
async function history() {
  const { jobs } = await api("/api/jobs");
  $("history").replaceChildren(element("option", "选择已保存报告")); $("history").firstChild.value = "";
  for (const item of jobs) { const option = element("option", `${new Date(item.startedAt).toLocaleString()} · ${item.target.host} · ${statuses[item.status]}`); option.value = item.id; $("history").append(option); }
  if (currentReport) $("history").value = currentReport.id;
  return jobs;
}
async function poll() {
  if (!runningId) return;
  try {
    const report = await api(`/api/jobs/${runningId}`);
    if (currentReport?.id === runningId) renderReport(report);
    if (report.finishedAt) {
      runningId = null;
      $("notice").textContent = "检测结束，完整报告与日志已保存本机。阴性结果只覆盖本次范围。";
      await history(); state(); return;
    }
  } catch (error) { $("notice").textContent = `读取进度失败，正在重试：${error.message}。不要重复启动任务。`; }
  pollTimer = setTimeout(poll, 700);
}
async function startScan(retest = false, onlyIds = null, reason = "post-repair") {
  if (runningId) return;
  const ids = retest ? [focusedId] : onlyIds || [...selected];
  const input = { target: retest ? currentReport.target : formTarget(), schemeIds: ids, schemeInputs: Object.fromEntries(ids.map(id => { const scheme = schemes.find(item => item.id === id) || currentReport?.results.find(item => item.scheme.id === id)?.scheme; return [id, scheme ? inputValues(scheme) : {}]; })), allowAuthProbe: $("allow-auth").checked, ...(retest ? { retestOf: currentReport.id, retestReason: reason, repairNote: $("repair-note").value } : {}) };
  try {
    $("start").disabled = true; $("retest").disabled = true;
    const report = await api("/api/jobs", input);
    runningId = report.id; focusedId = input.schemeIds[0];
    if (!retest) { $("fix-platform").value = input.target.platform === "windows" ? "windows" : "linux"; $("repair-note").value = ""; }
    renderReport(report); $("notice").textContent = "检测逐项运行中，可停止；关闭页面不会自动取消后台任务。";
    clearTimeout(pollTimer); await history(); pollTimer = setTimeout(poll, 100);
  } catch (error) { $("notice").textContent = error.message; if (error.message.includes("随机密码认证")) $("auth-options").open = true; state(); }
}

$("scan-form").addEventListener("submit", event => { event.preventDefault(); startScan(); });
$("retest").addEventListener("click", () => startScan(true, null, activeDetail().result?.status === "needs_input" ? "information-update" : "post-repair"));
$("cancel").addEventListener("click", async () => { try { await api(`/api/jobs/${runningId}/cancel`, {}); $("notice").textContent = "已请求停止，正在等待连接关闭。"; } catch (error) { $("notice").textContent = error.message; } });
$("web-protocol").addEventListener("change", () => { if (["443", "80"].includes($("web-port").value)) $("web-port").value = $("web-protocol").value === "https" ? 443 : 80; });
$("platform").addEventListener("change", () => { $("fix-platform").value = $("platform").value === "windows" ? "windows" : "linux"; renderFix(activeDetail().scheme); });
$("fix-platform").addEventListener("change", () => renderFix(activeDetail().scheme));
for (const button of document.querySelectorAll("[data-tab]")) button.addEventListener("click", () => {
  for (const item of document.querySelectorAll("[data-tab]")) { const active = item === button; item.setAttribute("aria-selected", String(active)); $("panel-" + item.dataset.tab).hidden = !active; }
});
$("history").addEventListener("change", async () => {
  if (!$("history").value) return;
  try { const report = await api(`/api/jobs/${$("history").value}`); schemeInputs = JSON.parse(JSON.stringify(report.schemeInputs || {})); fillTarget(report.target); $("fix-platform").value = report.target.platform === "windows" ? "windows" : "linux"; renderReport(report); }
  catch (error) { $("notice").textContent = error.message; }
});
$("export").addEventListener("click", () => { if (currentReport) saveFile(currentReport, `server-security-${currentReport.id}.json`); });
$("export-logs").addEventListener("click", () => saveFile({ reportId: currentReport?.id || null, schemeId: focusedId, logs: relevantLogs() }, `security-logs-${focusedId}.json`));
$("open-import").addEventListener("click", () => { $("import-panel").hidden = false; $("import-panel").scrollIntoView({ behavior: "smooth" }); });
$("close-import").addEventListener("click", () => { $("import-panel").hidden = true; });
$("template").addEventListener("click", async () => { try { saveFile(await api("/api/template"), "custom-http-check.json"); } catch (error) { $("import-notice").textContent = error.message; } });
function previewImport() {
  $("trust-import").checked = false;
  try { const value = JSON.parse($("scheme-json").value); $("import-preview").textContent = `${value.name || "未命名"} / ${value.driver || "未指定驱动"} / ${value.options?.method || ""} ${value.options?.pathInput ? `路径取自输入字段 ${value.options.pathInput}` : value.options?.path || ""} / ${value.flow?.length || 0} 个流程步骤 / ${value.inputs?.length || 0} 个输入字段。服务端会验证完整格式。`; }
  catch { $("import-preview").textContent = "请提供有效 JSON。"; }
}
$("scheme-json").addEventListener("input", previewImport);
$("scheme-file").addEventListener("change", async () => {
  const file = $("scheme-file").files[0]; if (!file) return;
  if (file.size > 65536) { $("import-notice").textContent = "方案文件不能超过 64 KiB。"; return; }
  $("scheme-json").value = await file.text(); previewImport();
});
$("import-scheme").addEventListener("click", async () => {
  if (!$("trust-import").checked) { $("import-notice").textContent = "请先检查方案并勾选来源确认。"; return; }
  try { const data = await api("/api/schemes", JSON.parse($("scheme-json").value)); schemes = data.schemes; setupLibrary(); focusedId = data.scheme.id; schemeRows(); renderDetail(); $("import-notice").textContent = "方案已导入并保存在本机；勾选后可检测。"; }
  catch (error) { $("import-notice").textContent = error.message; }
});

api("/api/config").then(async config => {
  token = config.token; schemes = config.schemes; setupLibrary();
  for (const scheme of schemes) if (!["openssh-long-password", "advisory-assessment"].includes(scheme.driver)) selected.add(scheme.id);
  focusedId = schemes[0]?.id; schemeRows(); renderDetail();
  if (config.catalogErrors.length) $("notice").textContent = `部分方案加载失败：${config.catalogErrors.join("；")}`;
  const jobs = await history(), running = jobs.find(item => item.status === "running");
  if (running) { runningId = running.id; const report = await api(`/api/jobs/${running.id}`); schemeInputs = report.schemeInputs || {}; fillTarget(report.target); renderReport(report); pollTimer = setTimeout(poll, 100); }
}).catch(error => { $("notice").textContent = `工具初始化失败：${error.message}`; $("start").textContent = "后端不可用"; });

$("scheme-search").addEventListener("input", schemeRows);
for (const id of ["group-filter", "severity-filter", "product-filter", "impact-filter", "mode-filter", "year-filter", "cohort-filter"]) $(id).addEventListener("change", schemeRows);
$("select-visible").addEventListener("click", () => { for (const scheme of visibleSchemes()) selected.add(scheme.id); schemeRows(); });
$("clear-selection").addEventListener("click", () => { selected.clear(); schemeRows(); });
$("host").addEventListener("change", () => { schemeInputs = {}; renderDetail(); $("notice").textContent = "目标地址已变更，已清空方案专用输入，避免沿用其他服务器的信息。"; });

$("select-auto").addEventListener("click", () => { selected.clear(); for (const scheme of schemes) if (scheme.driver !== "openssh-long-password") selected.add(scheme.id); schemeRows(); });
