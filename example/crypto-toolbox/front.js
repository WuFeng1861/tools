"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const state = {
    hashMode: "hash",
    symAction: "encrypt",
    codecAction: "encode",
    codec: "base64",
    hashGroups: [],
    symGroups: [],
    noticeTimer: null,
  };

  async function api(path, payload) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || `请求失败 (${res.status})`);
    return data.data;
  }

  function notify(msg, type = "success") {
    const el = $("notice");
    el.textContent = msg;
    el.className = "notice " + type;
    el.hidden = false;
    clearTimeout(state.noticeTimer);
    state.noticeTimer = setTimeout(() => { el.hidden = true; }, 4200);
  }

  function fmtBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(2) + " KB";
    return (n / 1024 / 1024).toFixed(2) + " MB";
  }

  // 通用分段按钮绑定
  function bindSeg(id, cb) {
    const box = $(id);
    box.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        box.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        cb(btn.dataset.val);
      });
    });
  }

  // 标签页切换
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => { t.classList.remove("active"); t.setAttribute("aria-selected", "false"); });
      tab.classList.add("active");
      tab.setAttribute("aria-selected", "true");
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      $("panel-" + tab.dataset.tab).classList.add("active");
    });
  });

  // 可靠复制：优先 execCommand（同步用户手势内最稳），再试 Clipboard API，最后回退本机后端写系统剪贴板
  function fallbackExecCopy(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;width:2px;height:2px;opacity:0;pointer-events:none;";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function copyText(text) {
    const val = String(text ?? "");
    if (!val) return false;
    // 1) 在用户点击的同步调用栈里立即尝试 execCommand，iframe sandbox 下成功率最高
    if (fallbackExecCopy(val)) return true;
    // 2) Clipboard API
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch { /* 继续回退 */ }
    // 3) 本机后端直接写入系统剪贴板（不受 iframe 剪贴板权限限制）
    try {
      const res = await fetch("/api/copy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: val }),
      });
      const data = await res.json().catch(() => ({}));
      return !!(res.ok && data.ok);
    } catch {
      return false;
    }
  }

  async function handleCopy(val) {
    if (!String(val || "")) {
      notify("当前没有可复制的内容", "error");
      return;
    }
    const ok = await copyText(val);
    if (ok) notify("已复制到剪贴板");
    else notify("自动复制受当前沙箱限制，已为你选中内容，请按 Ctrl+C 复制", "error");
  }

  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const el = $(btn.dataset.copy);
      handleCopy(el.value ?? el.textContent);
    });
  });
  document.querySelectorAll("[data-clear]").forEach((btn) => {
    btn.addEventListener("click", () => { $(btn.dataset.clear).value = ""; });
  });

  // ---------------- 1. 哈希摘要 ----------------
  function initHashCatalog(groups) {
    state.hashGroups = groups;
    const sel = $("hash-alg");
    sel.innerHTML = "";
    for (const g of groups) {
      const og = document.createElement("optgroup");
      og.label = g.group;
      for (const item of g.items) {
        const opt = document.createElement("option");
        opt.value = item.id;
        opt.textContent = item.name + (item.note ? `（${item.note}）` : "");
        og.appendChild(opt);
      }
      sel.appendChild(og);
    }
    sel.value = "sha256";
  }

  function currentHashIsXof() {
    const id = $("hash-alg").value;
    for (const g of state.hashGroups) {
      const it = g.items.find((i) => i.id === id);
      if (it) return !!it.xof;
    }
    return id === "shake128" || id === "shake256";
  }

  $("hash-alg").addEventListener("change", () => { $("hash-xof-row").hidden = !currentHashIsXof(); });

  bindSeg("hash-mode-seg", (val) => {
    state.hashMode = val;
    $("hash-key-wrap").hidden = val !== "hmac";
  });

  async function runHash() {
    try {
      const out = await api("/api/hash", {
        algorithm: $("hash-alg").value,
        mode: state.hashMode,
        data: $("hash-input").value,
        dataFormat: $("hash-in-format").value,
        key: $("hash-key").value,
        keyFormat: $("hash-key-format").value,
        outputFormat: $("hash-out-format").value,
        outputLength: Number($("hash-xof-len").value) || 32,
      });
      $("hash-output").value = out.result;
      $("hash-meta").textContent = `· ${out.bytes} 字节${out.hmac ? " · HMAC" : ""}`;
    } catch (e) { notify(e.message, "error"); }
  }

  async function runMultiHash() {
    try {
      const out = await api("/api/multi-hash", {
        data: $("hash-input").value,
        dataFormat: $("hash-in-format").value,
      });
      const tbody = $("multi-hash-body");
      tbody.innerHTML = "";
      for (const row of out.rows) {
        const tr = document.createElement("tr");
        tr.className = "copyable-row";
        tr.title = "点击复制该摘要";
        const td1 = document.createElement("td");
        td1.textContent = row.name;
        td1.style.fontWeight = "600";
        const td2 = document.createElement("td");
        td2.textContent = row.hex;
        tr.append(td1, td2);
        tr.addEventListener("click", () => handleCopy(row.hex));
        tbody.appendChild(tr);
      }
    } catch (e) { notify(e.message, "error"); }
  }

  $("btn-hash").addEventListener("click", runHash);
  $("btn-multi-hash").addEventListener("click", runMultiHash);
  $("hash-input").addEventListener("input", () => { runHash(); runMultiHash(); });
  ["hash-alg", "hash-out-format", "hash-in-format", "hash-key", "hash-key-format", "hash-xof-len"].forEach((id) => $(id).addEventListener("input", runHash));
  $("btn-hash-sample").addEventListener("click", () => { $("hash-input").value = "你好，世界！1234567890"; runHash(); runMultiHash(); });
  $("btn-hash-to-sym").addEventListener("click", () => {
    $("sym-input").value = $("hash-output").value;
    $("sym-input-format").value = "utf8";
    switchToTab("symmetric");
    notify("已将结果填入对称加解密输入框");
  });
  function switchToTab(name) {
    document.querySelector(`.tab[data-tab="${name}"]`).click();
  }

  $("btn-pbkdf2").addEventListener("click", async () => {
    try {
      const out = await api("/api/pbkdf2", {
        password: $("hash-input").value,
        salt: $("pbk-salt").value,
        iterations: Number($("pbk-iter").value),
        keyLength: Number($("pbk-len").value),
        digest: $("pbk-digest").value,
      });
      $("hash-output").value = out.result;
      $("hash-meta").textContent = `· PBKDF2-${$("pbk-digest").value.toUpperCase()} ${out.iterations} 次迭代`;
      notify("PBKDF2 密钥已派生（将上方输入框内容作为口令）");
    } catch (e) { notify(e.message, "error"); }
  });

  // ---------------- 2. 对称加解密 ----------------
  function initSymmetricCatalog(groups) {
    state.symGroups = groups;
    const famSel = $("sym-family");
    famSel.innerHTML = "";
    groups.forEach((g, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = g.label;
      famSel.appendChild(opt);
    });
    famSel.addEventListener("change", fillVariants);
    fillVariants();
  }

  function fillVariants() {
    const g = state.symGroups[Number($("sym-family").value)];
    const varSel = $("sym-variant");
    varSel.innerHTML = "";
    g.variants.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.label;
      varSel.appendChild(opt);
    });
    // 默认 AES-128-GCM 还是 CBC？默认选 CBC 更直观兼容，用户可切 GCM
    if (g.family === "AES") {
      const cbc = g.variants.find((v) => v.id === "aes-128-cbc");
      if (cbc) varSel.value = cbc.id;
    }
    $("sym-desc").textContent = g.note || "";
    updateVariantInfo();
  }

  function currentVariant() {
    const g = state.symGroups[Number($("sym-family").value)];
    return g ? g.variants.find((v) => v.id === $("sym-variant").value) || g.variants[0] : null;
  }

  function updateVariantInfo() {
    const v = currentVariant();
    if (!v) return;
    $("sym-key-len").textContent = v.family === "RC4" ? "（可变长度）" : `（标准 ${v.keyBytes} 字节 / ${v.bits} 位）`;
    $("sym-iv-len").textContent = v.ivBytes ? `（${v.ivBytes} 字节）` : "（此模式无需 IV）";
    $("sym-aead-fields").style.opacity = v.aead || v.mode === "stream" ? "1" : "0.75";
    if (v.mode === "ecb" && $("sym-pack").checked) { /* ECB 仅内嵌盐 */ }
    // 解密时默认输出 UTF-8 明文更顺手；加密默认 Base64
    if (state.symAction === "decrypt") $("sym-output-format").value = "utf8";
    else if ($("sym-output-format").value === "utf8") $("sym-output-format").value = "base64";
    updateInputLabel();
  }

  function updateInputLabel() {
    const label = state.symAction === "encrypt" ? "明文（加密输入）" : "密文（解密输入）";
    $("sym-input-label").firstChild.textContent = label;
    $("btn-sym-run").textContent = state.symAction === "encrypt" ? "执行加密" : "执行解密";
  }

  $("sym-family").addEventListener("change", fillVariants);
  $("sym-variant").addEventListener("change", updateVariantInfo);
  bindSeg("sym-action-seg", (val) => {
    state.symAction = val;
    if (val === "decrypt") {
      // 自动从当前输出编码推导（例如加密结果输出为 Hex 时，自动切到 Hex 输入，保证互换后直接解密成功）
      const outFmt = $("sym-output-format").value;
      if (outFmt === "hex" || outFmt === "hexUpper" || outFmt === "hexSpaced") $("sym-input-format").value = "hex";
      else if (outFmt === "utf8") $("sym-input-format").value = "base64";
      else $("sym-input-format").value = outFmt;
    } else {
      $("sym-input-format").value = "utf8";
    }
    updateVariantInfo();
  });

  $("btn-toggle-advanced").addEventListener("click", () => {
    const adv = $("sym-advanced");
    adv.hidden = !adv.hidden;
    $("btn-toggle-advanced").textContent = adv.hidden ? "展开高级参数（IV / AAD / Tag / 填充）" : "收起高级参数";
  });

  $("btn-gen-key").addEventListener("click", async () => {
    const v = currentVariant();
    const bytes = v && v.family !== "RC4" ? v.keyBytes : 16;
    const out = await api("/api/secret", { kind: "key", bytes });
    $("sym-key").value = out.hex;
    $("sym-key-format").value = "hex";
    $("sym-key-derive").value = "raw";
    notify(`已生成 ${bytes} 字节随机密钥（Hex）`);
  });

  $("btn-gen-iv").addEventListener("click", async () => {
    const v = currentVariant();
    const bytes = (v && v.ivBytes) || 16;
    const out = await api("/api/secret", { kind: "iv", bytes });
    $("sym-iv").value = out.hex;
    $("sym-iv-format").value = "hex";
    if ($("sym-advanced").hidden) $("btn-toggle-advanced").click();
    notify(`已生成 ${bytes} 字节随机 IV（Hex）`);
  });

  $("btn-fill-demo").addEventListener("click", () => {
    $("sym-key").value = "my-secret-key-123";
    $("sym-key-format").value = "utf8";
    $("sym-key-derive").value = "auto";
    $("sym-iv").value = "";
    $("sym-aad").value = "";
    $("sym-tag").value = "";
    $("sym-pack").checked = true;
    $("sym-padding").value = "pkcs7";
    $("sym-input").value = "这是一段需要保密的中文消息，Hello AES!";
    state.symAction === "encrypt" ? ($("sym-input-format").value = "utf8") : null;
  });

  async function runSymmetric() {
    try {
      const out = await api("/api/symmetric", {
        action: state.symAction,
        variant: $("sym-variant").value,
        key: $("sym-key").value,
        keyFormat: $("sym-key-format").value,
        keyDerive: $("sym-key-derive").value,
        iv: $("sym-iv").value,
        ivFormat: $("sym-iv-format").value,
        padding: $("sym-padding").value,
        aad: $("sym-aad").value,
        tag: $("sym-tag").value,
        tagFormat: "hex",
        input: $("sym-input").value,
        inputFormat: $("sym-input-format").value,
        outputFormat: $("sym-output-format").value,
        pack: $("sym-pack").checked,
      });
      $("sym-output").value = out.result;
      const badge = $("sym-status");
      badge.hidden = false;
      badge.classList.remove("bad");
      badge.textContent = out.action === "encrypt" ? "✓ 加密成功" : "✓ 解密成功";
      const meta = $("sym-meta");
      meta.innerHTML = "";
      const addMeta = (k, v) => {
        if (!v) return;
        const s = document.createElement("span");
        const b = document.createElement("b");
        b.textContent = v;
        s.append(document.createTextNode(k + "："), b);
        meta.appendChild(s);
      };
      addMeta("算法", out.variant);
      addMeta("输入/输出字节", `${out.bytesIn} / ${out.bytesOut}`);
      addMeta("模式说明", out.envelope);
      addMeta("IV (Hex)", out.ivHex);
      addMeta("盐 (Hex)", out.saltHex);
      addMeta("AuthTag (Hex)", out.tagHex);
      if (out.binaryWarning) notify(out.binaryWarning, "error");
      else if (out.tagHex || out.ivHex) {
        // 展开高级参数以便用户可查看/复用生成的 IV 与 Tag
        if (out.ivHex) { $("sym-iv").value = out.ivHex; $("sym-iv-format").value = "hex"; }
        if (out.tagHex) $("sym-tag").value = out.tagHex;
      }
    } catch (e) {
      $("sym-status").hidden = false;
      $("sym-status").classList.add("bad");
      $("sym-status").textContent = "✕ 操作失败";
      notify(e.message, "error");
    }
  }

  $("btn-sym-run").addEventListener("click", runSymmetric);
  $("btn-sym-swap").addEventListener("click", () => {
    const val = $("sym-output").value;
    if (!val) return notify("请先生成结果再互换", "error");
    const prevOutFmt = $("sym-output-format").value;
    $("sym-input").value = val;
    const next = state.symAction === "encrypt" ? "decrypt" : "encrypt";
    document.querySelector(`#sym-action-seg .seg-btn[data-val="${next}"]`).click();
    if (next === "decrypt") {
      $("sym-input-format").value = prevOutFmt === "hexUpper" || prevOutFmt === "hexSpaced" ? "hex" : prevOutFmt;
    }
    notify(`已切换到「${next === "encrypt" ? "加密" : "解密"}」并匹配输入编码，可直接点击执行验证往返`);
  });
  $("btn-sym-to-hash").addEventListener("click", () => {
    $("hash-input").value = $("sym-output").value;
    $("hash-in-format").value = $("sym-output-format").value === "hex" || $("sym-output-format").value === "hexUpper" ? "hex" : $("sym-output-format").value === "utf8" ? "utf8" : "base64";
    switchToTab("hash");
    runHash(); runMultiHash();
  });

  // ---------------- 3. 非对称 ----------------
  $("kp-type").addEventListener("change", () => {
    const t = $("kp-type").value;
    $("kp-modulus-wrap").hidden = t !== "rsa";
    $("kp-curve-wrap").hidden = t !== "ec";
  });

  $("btn-gen-keypair").addEventListener("click", async () => {
    try {
      $("btn-gen-keypair").textContent = "生成中…";
      $("btn-gen-keypair").disabled = true;
      const out = await api("/api/keypair", {
        type: $("kp-type").value,
        modulusLength: Number($("kp-modulus").value),
        curve: $("kp-curve").value,
        passphrase: $("kp-passphrase").value,
      });
      $("kp-public").value = out.publicKey;
      $("kp-private").value = out.privateKey;
      notify("密钥对已生成（PEM 格式）");
    } catch (e) { notify(e.message, "error"); }
    finally {
      $("btn-gen-keypair").textContent = "生成密钥对";
      $("btn-gen-keypair").disabled = false;
    }
  });

  $("btn-pub-to-rsa").addEventListener("click", () => {
    $("rsa-public").value = $("kp-public").value;
    $("rsa-hash").value = "sha256";
    notify("公钥已填入下方 RSA 公钥栏");
  });
  $("btn-priv-to-rsa").addEventListener("click", () => {
    $("rsa-private").value = $("kp-private").value;
    $("rsa-passphrase").value = $("kp-passphrase").value;
    notify("私钥（及口令）已填入下方 RSA 私钥栏");
  });

  $("rsa-action").addEventListener("change", () => {
    const a = $("rsa-action").value;
    $("rsa-sig-wrap").hidden = a !== "verify";
    $("rsa-cipher-fmt-wrap").hidden = a !== "decrypt";
    // 仅在没有自动跳转场景时更新提示；输入框的原文永远保留，不自动清空
    $("rsa-input-label").firstChild.textContent = a === "verify" ? "原始消息（必须与签名时的原文完全一致，含空格换行）" : (a === "decrypt" ? "密文" : "消息 / 原文");
    $("btn-rsa-to-verify").textContent = a === "verify" ? "立即验签" : a === "sign" ? "用当前输出自动验签" : a === "encrypt" ? "用当前密文解密" : "执行";
    $("rsa-padding").disabled = a === "sign" || a === "verify";
    $("rsa-padding").parentElement.style.opacity = $("rsa-padding").disabled ? "0.5" : "1";
  });

  async function runRsa(actionOverride) {
    try {
      const action = actionOverride || $("rsa-action").value;
      if (action === "verify") {
        if (!$("rsa-signature").value.trim()) throw new Error("请在「签名值」框中粘贴要验证的签名（Base64 或 Hex）");
        if (!$("rsa-public").value.trim()) throw new Error("请在「公钥 PEM」框中填入对应的公钥");
        if (!$("rsa-input").value && !window.confirm("「原始消息」框当前是空的！\n\n如果你签名时输入过文字（例如中文内容），在这里用空字符串验签一定会返回「无效」。\n\n点「取消」返回去把签名时的原文填进「原始消息」框；只有当你签名时原文本身确实是空的，才点「确定」。")) {
          return;
        }
      }
      const outFmt = action === "decrypt" && $("rsa-out-format").value !== "hex" ? "utf8" : $("rsa-out-format").value;
      const out = await api("/api/rsa", {
        action,
        input: $("rsa-input").value,
        inputFormat: $("rsa-input-format").value,
        cipherFormat: action === "decrypt" ? $("rsa-cipher-format").value : undefined,
        outputFormat: outFmt,
        publicKey: $("rsa-public").value,
        privateKey: $("rsa-private").value,
        passphrase: $("rsa-passphrase").value,
        padding: $("rsa-padding").value,
        oaepHash: $("rsa-hash").value,
        hash: $("rsa-hash").value,
        signature: $("rsa-signature").value,
      });
      if (action === "verify") {
        const msgPreview = JSON.stringify($("rsa-input").value.length > 40 ? $("rsa-input").value.slice(0, 40) + "…" : $("rsa-input").value);
        $("rsa-output").textContent = out.valid
          ? `✓ 签名验证通过（Valid）\n算法：${out.algorithm} · 已验证原文：${msgPreview}`
          : `✕ 签名无效（Invalid）\n算法：${out.algorithm} · 本次用于验签的原文是：${msgPreview}（${$("rsa-input").value.length} 个字符）\n原因排查：\n1. 「原始消息」是否与签名时一字不差？哪怕多一个空格或换行符都不行（如果原文末尾有回车换行，点验签框右侧看光标位置）。\n2. 公钥是否是刚才签名那把私钥对应的公钥？（重新生成密钥对后公钥会变）\n3. RSA 签名时如果填了私钥口令或改过摘要算法（SHA-256/512），验签时也要保持一致；Ed25519 不受哈希算法选项影响。`;
        $("rsa-output").dataset.lastAction = action;
        notify(out.valid ? "验签通过" : "验签失败：原文或公钥与签名不匹配（详情见下方操作结果）", out.valid ? "success" : "error");
      } else if (action === "decrypt" && outFmt === "utf8" && out.result.includes("\uFFFD")) {
        // 非文本二进制明文时回退展示 Hex，避免乱码
        $("rsa-output").textContent = out.hex;
        $("rsa-output").dataset.lastAction = action;
        notify("解密结果为二进制数据，已用 Hex 展示");
      } else {
        $("rsa-output").textContent = out.result;
        $("rsa-output").dataset.lastAction = action;
        $("btn-rsa-to-verify").textContent = action === "encrypt" ? "解密当前输出" : action === "sign" ? "用当前输出验签" : "执行";
        notify(action === "encrypt" ? "RSA 加密完成" : action === "decrypt" ? "RSA 解密完成" : "签名已生成");
      }
    } catch (e) {
      $("rsa-output").textContent = "错误：" + e.message;
      notify(e.message, "error");
    }
  }

  $("btn-rsa-run").addEventListener("click", () => runRsa());
  $("btn-rsa-to-verify").addEventListener("click", () => {
    const a = $("rsa-action").value;
    // 如果当前已经是「公钥验签」模式，用户点这个按钮直接用签名框里的值去验当前原文框里的原文
    if (a === "verify") {
      runRsa("verify");
      return;
    }
    const outText = $("rsa-output").textContent.trim();
    const firstLine = outText.split("\n")[0].trim();
    if (!firstLine || firstLine.startsWith("错误") || firstLine.startsWith("✕") || firstLine.startsWith("✓")) {
      return notify("请先点击「执行」生成签名（或 RSA 密文）后再一键验签", "error");
    }
    const last = $("rsa-output").dataset.lastAction;
    if (last === "encrypt") {
      $("rsa-action").value = "decrypt";
      $("rsa-action").dispatchEvent(new Event("change"));
      const encFmt = $("rsa-out-format").value === "hex" ? "hex" : "base64";
      $("rsa-cipher-format").value = encFmt;
      $("rsa-out-format").value = "utf8";
      $("rsa-input").value = outText;
      runRsa("decrypt").then(() => { $("rsa-out-format").value = "base64"; });
      return;
    }
    if (last !== "sign") {
      return notify("请先选择「私钥签名」并点「执行」生成签名，再一键验签", "error");
    }
    // 自动把签名结果带入签名框，保留原文框不动，自动带上刚生成的公钥
    $("rsa-signature").value = firstLine;
    if (!$("rsa-public").value.trim() && $("kp-public").value.trim()) {
      $("rsa-public").value = $("kp-public").value;
    }
    $("rsa-action").value = "verify";
    $("rsa-action").dispatchEvent(new Event("change"));
    runRsa("verify");
    notify("已自动带入签名结果与当前原文，正在为你验签…");
  });
  $("btn-copy-rsa").addEventListener("click", () => {
    handleCopy($("rsa-output").textContent);
  });

  // ---------------- 4. 编码与古典密码 ----------------
  $("codec-chips").querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("codec-chips").querySelectorAll(".chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.codec = chip.dataset.codec;
      updateCodecFields();
      runCodec();
    });
  });
  bindSeg("codec-action-seg", (val) => { state.codecAction = val; updateCodecFields(); runCodec(); });

  function updateCodecFields() {
    const c = state.codec;
    $("codec-opt1-wrap").hidden = c !== "caesar" && c !== "railfence";
    $("codec-param1").placeholder = c === "railfence" ? "栅栏数" : "偏移量";
    $("codec-param1").value = c === "railfence" ? "3" : (c === "caesar" ? "3" : $("codec-param1").value);
    $("codec-key-wrap").hidden = c !== "vigenere";
    $("codec-fmt-wrap").hidden = !["base64", "base64url", "base32", "base58", "hex"].includes(c) || state.codecAction !== "decode";
    $("codec-in-fmt-wrap").hidden = !["base64", "base64url", "base32", "base58", "hex"].includes(c) || state.codecAction !== "encode";
  }

  async function runCodec() {
    try {
      const c = state.codec;
      const out = await api("/api/codec", {
        codec: c,
        action: state.codecAction,
        input: $("codec-input").value,
        inputFormat: $("codec-in-format").value,
        outputFormat: $("codec-out-format").value,
        shift: Number($("codec-param1").value),
        rails: Number($("codec-param1").value),
        key: $("codec-key").value,
      });
      $("codec-output").value = out.result;
      $("codec-meta").textContent = `· ${out.result.length} 个字符`;
    } catch (e) { notify(e.message, "error"); }
  }

  $("btn-codec-run").addEventListener("click", runCodec);
  $("codec-input").addEventListener("input", runCodec);
  ["codec-param1", "codec-key", "codec-out-format", "codec-in-format"].forEach((id) => $(id).addEventListener("input", runCodec));
  $("btn-codec-swap").addEventListener("click", () => {
    if (!$("codec-output").value) return;
    $("codec-input").value = $("codec-output").value;
    document.querySelector(`#codec-action-seg .seg-btn[data-val="${state.codecAction === "encode" ? "decode" : "encode"}"]`).click();
  });

  // ---------------- 5. 进制换算 ----------------
  async function runRadixOverviewAuto() {
    try {
      const from = Number($("radix-from").value) || 10;
      const bases = [2, 4, 8, 10, 16, 32, 36, 58, 62];
      const labels = { 2: "二进制 BIN", 4: "四进制", 8: "八进制 OCT", 10: "十进制 DEC", 16: "十六进制 HEX", 32: "三十二进制", 36: "三十六进制", 58: "Base58", 62: "六十二进制" };
      const results = await Promise.all(bases.map(async (b) => {
        try {
          const r = await api("/api/radix", { value: $("radix-value").value, fromBase: from, toBase: b, fractionDigits: Number($("radix-frac").value) || 16 });
          return { b, result: r.result };
        } catch { return null; }
      }));
      const tbody = $("radix-all-body");
      tbody.innerHTML = "";
      for (const item of results) {
        if (!item) continue;
        const tr = document.createElement("tr");
        tr.className = "copyable-row";
        tr.title = "点击复制";
        const td0 = document.createElement("td"); td0.style.fontWeight = "600"; td0.textContent = labels[item.b] + ` (${item.b})`;
        const td1 = document.createElement("td"); td1.textContent = item.result;
        const td2 = document.createElement("td");
        const btn = document.createElement("button");
        btn.type = "button"; btn.className = "mini"; btn.textContent = "复制";
        td2.appendChild(btn);
        tr.append(td0, td1, td2);
        const copy = (ev) => {
          if (ev) ev.stopPropagation();
          handleCopy(item.result);
        };
        tr.addEventListener("click", copy);
        btn.addEventListener("click", copy);
        tbody.appendChild(tr);
      }
    } catch (e) { notify(e.message, "error"); }
  }

  let radixDebounce = null;
  function scheduleRadix() {
    clearTimeout(radixDebounce);
    radixDebounce = setTimeout(() => {
      const value = $("radix-value").value;
      if (!value.trim()) { $("radix-output").value = ""; $("radix-meta").textContent = ""; return; }
      api("/api/radix", {
        value, fromBase: Number($("radix-from").value) || 10, toBase: Number($("radix-to").value) || 16,
        fractionDigits: Number($("radix-frac").value) || 16,
      }).then((out) => {
        $("radix-output").value = out.result;
        $("radix-meta").textContent = `整数位长度：${out.bitLength} bit（约 ${out.byteLength} 字节） · 0x 写法：${out.prefixes["16"]} · 0b 写法：${out.prefixes["2"]}`;
        runRadixOverviewAuto();
      }).catch((e) => {
        $("radix-meta").textContent = "⚠ " + e.message;
      });
    }, 90);
  }

  ["radix-value", "radix-from", "radix-to", "radix-frac"].forEach((id) => $(id).addEventListener("input", scheduleRadix));
  $("btn-radix-swap").addEventListener("click", () => {
    const f = $("radix-from").value;
    $("radix-from").value = $("radix-to").value;
    $("radix-to").value = f;
    if ($("radix-output").value) $("radix-value").value = $("radix-output").value;
    scheduleRadix();
  });
  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [f, t] = btn.dataset.preset.split("-");
      $("radix-from").value = f; $("radix-to").value = t;
      scheduleRadix();
    });
  });
  document.querySelectorAll(".base-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".base-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      $("radix-from").value = chip.dataset.base;
      scheduleRadix();
    });
  });
  $("btn-radix-auto").addEventListener("click", async () => {
    try {
      const out = await api("/api/radix-auto", { value: $("radix-value").value });
      $("radix-from").value = out.detectedBase;
      $("radix-to").value = 10;
      notify(`已识别为 ${out.detectedBase} 进制，转换结果 ${out.dec}`);
      scheduleRadix();
    } catch (e) { notify(e.message, "error"); }
  });

  $("btn-bit-run").addEventListener("click", async () => {
    try {
      const out = await api("/api/bitwise", { op: $("bit-op").value, a: $("bit-a").value, b: $("bit-b").value, bits: Number($("bit-width").value) });
      $("bit-result").textContent = `DEC: ${out.dec}\nHEX: ${out.hex}\nOCT: ${out.oct}\nBIN: ${out.binaryGrouped}`;
    } catch (e) { notify(e.message, "error"); }
  });
  function toggleBitB() {
    $("bit-b-wrap").hidden = $("bit-op").value === "not";
  }
  $("bit-op").addEventListener("change", () => { toggleBitB(); $("btn-bit-run").click(); });
  toggleBitB();

  $("btn-ascii-run").addEventListener("click", async () => {
    try {
      const out = await api("/api/ascii-base", { text: $("ascii-text").value });
      $("ascii-result").textContent = `十进制: ${out.dec}\n十六进制: ${out.hex}\n八进制: ${out.oct}\n二进制: ${out.bin}\nUnicode码点(HEX): ${out.utf16}`;
    } catch (e) { notify(e.message, "error"); }
  });

  $("btn-ieee-run").addEventListener("click", async () => {
    try {
      const out = await api("/api/ieee754", { value: Number($("ieee-val").value), precision: Number($("ieee-precision").value) });
      $("ieee-result").textContent = `HEX (大端): ${out.hex}\nHEX (小端): ${out.hexLE}\n符号位 [1]: ${out.sign}\n指数位 [${out.exponent.length}]: ${out.exponent} (无符号值 ${out.biasedExponent})\n尾数位 [${out.mantissa.length}]: ${out.mantissa}\n完整二进制:\n${out.binary}`;
    } catch (e) { notify(e.message, "error"); }
  });

  // 初始化
  (async () => {
    try {
      const res = await fetch("/api/catalog");
      const cat = await res.json();
      if (!cat.ok) throw new Error(cat.error || "无法加载算法目录");
      initHashCatalog(cat.hashes);
      initSymmetricCatalog(cat.symmetric);
      $("hash-xof-row").hidden = !currentHashIsXof();
      updateVariantInfo();
      await runHash();
      await runMultiHash();
      scheduleRadix();
      $("btn-bit-run").click();
      $("btn-ascii-run").click();
      $("btn-ieee-run").click();
      runCodec();
    } catch (e) {
      notify("初始化失败：" + e.message, "error");
    }
  })();
})();
