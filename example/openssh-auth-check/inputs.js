"use strict";

const TYPES = ["text", "textarea", "select", "checkbox", "number"];
const ID = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const forbidden = /password|private.?key|passphrase|secret|token|credential|密码|私钥|口令|令牌/i;

function validateInputDefinitions(definitions = []) {
  if (!Array.isArray(definitions) || definitions.length > 12) throw new Error("每个方案最多定义 12 个输入字段。");
  const seen = new Set();
  for (const field of definitions) {
    if (!field || !ID.test(field.id || "") || seen.has(field.id)) throw new Error("输入字段 id 无效或重复。");
    seen.add(field.id);
    if (!TYPES.includes(field.type) || typeof field.label !== "string" || !field.label || field.label.length > 150 || forbidden.test(field.id) || forbidden.test(field.label)) throw new Error("输入字段格式无效；不支持密码、私钥、令牌等凭据字段。");
    if (field.required !== undefined && typeof field.required !== "boolean") throw new Error("required 应为布尔值。");
    for (const key of ["help", "placeholder"]) if (field[key] !== undefined && (typeof field[key] !== "string" || field[key].length > 4000)) throw new Error("输入说明过长或无效。");
    if (field.maxLength !== undefined && (!Number.isInteger(field.maxLength) || field.maxLength < 1 || field.maxLength > 4000)) throw new Error("输入长度应为 1–4000。");
    if (field.type === "select") {
      if (!Array.isArray(field.choices) || !field.choices.length || field.choices.length > 20) throw new Error("下拉字段需要 1–20 个选项。");
      const options = new Set();
      for (const choice of field.choices) {
        if (!choice || typeof choice.value !== "string" || !choice.value || choice.value.length > 100 || typeof choice.label !== "string" || !choice.label || choice.label.length > 150 || options.has(choice.value)) throw new Error("下拉选项无效或重复。");
        options.add(choice.value);
      }
    }
    if (field.targetKey !== undefined && !["username", "expectedFingerprint"].includes(field.targetKey)) throw new Error("不支持该目标字段绑定。");
    if (field.requiredWhen && (!ID.test(field.requiredWhen.field || "") || typeof field.requiredWhen.equals !== "string")) throw new Error("条件必填规则无效。");
    if (field.acquisition) {
      for (const system of ["linux", "windows"]) {
        const steps = field.acquisition[system] || [];
        if (!Array.isArray(steps) || steps.length > 6 || steps.some(step => !step || typeof step.detail !== "string" || step.detail.length > 4000 || step.command !== undefined && (typeof step.command !== "string" || step.command.length > 4000))) throw new Error("信息获取步骤格式无效。");
      }
    }
  }
  for (const field of definitions) if (field.requiredWhen && (!seen.has(field.requiredWhen.field) || field.requiredWhen.field === field.id)) throw new Error("条件字段不存在或引用自身。");
  return definitions;
}

function collectInputs(scheme, supplied = {}, target = {}) {
  const values = {}, errors = [];
  if (!supplied || typeof supplied !== "object" || Array.isArray(supplied)) supplied = {};
  for (const field of scheme.inputs || []) {
    let value = Object.prototype.hasOwnProperty.call(supplied, field.id) ? supplied[field.id] : field.targetKey ? target[field.targetKey] : field.default;
    if (value === undefined || value === null) value = field.type === "checkbox" ? false : "";
    if (field.type === "checkbox") {
      if (typeof value !== "boolean") { errors.push({ field: field.id, message: `${field.label}应为勾选值。` }); value = false; }
    } else {
      if (!["string", "number"].includes(typeof value)) { errors.push({ field: field.id, message: `${field.label}格式无效。` }); value = ""; }
      value = String(value).trim();
      if (value.length > (field.maxLength || 1000) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) { errors.push({ field: field.id, message: `${field.label}过长或含控制字符。` }); value = ""; }
      if (field.type === "select" && value && !field.choices.some(choice => choice.value === value)) { errors.push({ field: field.id, message: `请从${field.label}的选项中选择。` }); value = ""; }
      if (field.type === "number" && value && !Number.isFinite(Number(value))) { errors.push({ field: field.id, message: `${field.label}必须是数字。` }); value = ""; }
    }
    values[field.id] = value;
  }
  for (const field of scheme.inputs || []) {
    const required = field.required || field.requiredWhen && values[field.requiredWhen.field] === field.requiredWhen.equals;
    if (required && (field.type === "checkbox" ? values[field.id] !== true : values[field.id] === "")) errors.push({ field: field.id, message: `请填写或确认：${field.label}` });
  }
  return { values, errors };
}

module.exports = { validateInputDefinitions, collectInputs };
