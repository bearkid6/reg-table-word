import { buildDocx } from "./docx.js";
import { EXAMPLE_TEXT } from "./example.js";
import { parseRegressionText } from "./parse.js";
import { present, suggestParen } from "./present.js";
import { renderPlain, renderWordHtml, tableRows } from "./render.js";

const source = document.querySelector("#source");
const summary = document.querySelector("#summary");
const warnings = document.querySelector("#warnings");
const preview = document.querySelector("#preview");
const previewEmpty = document.querySelector("#preview-empty");
const copyStatus = document.querySelector("#copy-status");
const editor = document.querySelector("#editor");
const titleInput = document.querySelector("#title");
const noteInput = document.querySelector("#note");
const parenSelect = document.querySelector("#paren");
const digitsSelect = document.querySelector("#digits");
const starSelect = document.querySelector("#stars");
const copyButton = document.querySelector("#copy");
const downloadButton = document.querySelector("#download");

const EXAMPLE_LABELS = {
  ad: "广告投入",
  size: "企业规模",
  lev: "资产负债率",
};

let parsed = null;
let doc = null;
let noteManual = false;
let titleTouched = false;
const nameEdits = new Map();
let headerEdits = [];
let dependentEdits = [];

document.querySelector("#parse").addEventListener("click", () => applyParse(source.value));
document.querySelector("#example").addEventListener("click", loadExample);
document.querySelector("#clear").addEventListener("click", clearAll);
document.querySelector("#import").addEventListener("click", () => document.querySelector("#file").click());
document.querySelector("#file").addEventListener("change", importFile);
document.querySelector("#reset-note").addEventListener("click", () => {
  noteManual = false;
  if (parsed) rebuild();
});
parenSelect.addEventListener("change", () => parsed && rebuild());
digitsSelect.addEventListener("change", () => parsed && rebuild());
starSelect.addEventListener("change", () => parsed && rebuild());
titleInput.addEventListener("input", () => {
  titleTouched = true;
  if (!doc) return;
  doc.title = titleInput.value;
  renderPreview();
});
noteInput.addEventListener("input", () => {
  noteManual = true;
  if (!doc) return;
  doc.note = noteInput.value;
  renderPreview();
});
source.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    applyParse(source.value);
  }
});

function loadExample() {
  source.value = EXAMPLE_TEXT;
  applyParse(EXAMPLE_TEXT);
  if (!doc) return;
  for (const variable of doc.variables) {
    const label = EXAMPLE_LABELS[variable.originals[0]];
    if (!label) continue;
    variable.display = label;
    nameEdits.set(variable.key, label);
  }
  doc.models.forEach((model, index) => {
    model.dependent = "营业收入";
    dependentEdits[index] = "营业收入";
  });
  doc.title = "表 1\u3000营业收入的基准回归";
  titleInput.value = doc.title;
  titleTouched = true;
  renderEditor();
  renderPreview();
}

function clearAll() {
  source.value = "";
  parsed = null;
  doc = null;
  noteManual = false;
  titleTouched = false;
  nameEdits.clear();
  headerEdits = [];
  dependentEdits = [];
  titleInput.value = "";
  noteInput.value = "";
  summary.textContent = "还没有解析。";
  warnings.replaceChildren();
  preview.replaceChildren();
  editor.replaceChildren();
  previewEmpty.hidden = false;
  copyStatus.textContent = "";
  copyButton.disabled = true;
  downloadButton.disabled = true;
}

function importFile(event) {
  const [file] = event.target.files || [];
  event.target.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    source.value = String(reader.result || "");
    applyParse(source.value);
  };
  reader.readAsText(file);
}

function applyParse(text) {
  parsed = parseRegressionText(text);
  noteManual = false;
  titleTouched = false;
  nameEdits.clear();
  headerEdits = [];
  dependentEdits = [];
  parenSelect.value = suggestParen(parsed);
  digitsSelect.value = "raw";
  starSelect.value = "auto";
  rebuild();
}

function rebuild() {
  doc = present(parsed, {
    paren: parenSelect.value,
    digits: digitsSelect.value,
    starMode: starSelect.value,
    title: titleTouched ? titleInput.value : undefined,
  });
  doc.variables.forEach((variable) => {
    if (nameEdits.has(variable.key)) variable.display = nameEdits.get(variable.key);
  });
  doc.models.forEach((model, index) => {
    if (headerEdits[index] != null) model.header = headerEdits[index];
    if (dependentEdits[index] != null) model.dependent = dependentEdits[index];
  });
  if (!titleTouched) titleInput.value = doc.title;
  if (noteManual) doc.note = noteInput.value;
  else noteInput.value = doc.note;
  renderStatus();
  renderEditor();
  renderPreview();
}

function renderStatus() {
  const ready = doc.variables.length > 0 || doc.stats.length > 0;
  summary.textContent = parsed.source === "none" || !ready
    ? "没有生成表格。"
    : `识别为${parsed.sourceLabel}，${doc.models.length} 个模型，${doc.variables.length} 个变量。`;
  warnings.replaceChildren();
  const banner = document.createElement("div");
  banner.className = doc.uncertain ? "banner warn" : (doc.warnings.length ? "banner info" : "banner ok");
  const lead = document.createElement("p");
  lead.textContent = doc.uncertain
    ? "有些地方没有读准。空着的格子表示原文里没有这个数，或这一格无法识别。"
    : (doc.warnings.length ? "数字已按原文填入。请看下面的说明。" : "读到的数字都来自原文，没有另行推算缺失的系数。");
  banner.append(lead);
  if (doc.warnings.length) {
    const list = document.createElement("ul");
    doc.warnings.forEach((warning) => {
      const item = document.createElement("li");
      item.textContent = warning;
      list.append(item);
    });
    banner.append(list);
  }
  warnings.append(banner);
}

function renderPreview() {
  preview.replaceChildren();
  const ready = doc && (doc.variables.length || doc.stats.length);
  previewEmpty.hidden = Boolean(ready);
  copyButton.disabled = !ready;
  downloadButton.disabled = !ready;
  if (!ready) return;
  const caption = document.createElement("p");
  caption.className = "caption";
  caption.textContent = doc.title || "";
  const table = document.createElement("table");
  table.className = "three-line";
  const rows = tableRows(doc);
  const headCount = rows.filter((row) => row.kind === "head").length;
  rows.forEach((row, index) => {
    const tr = document.createElement("tr");
    if (index === headCount - 1) tr.className = "head-rule";
    row.cells.forEach((cell, cellIndex) => {
      const el = document.createElement(index < headCount ? "th" : "td");
      if (index < headCount && cellIndex === 0) el.scope = "col";
      el.textContent = cell.text;
      tr.append(el);
    });
    table.append(tr);
  });
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = doc.note || "";
  preview.append(caption, table, note);
}

function renderEditor() {
  editor.replaceChildren();
  if (!doc || (!doc.models.length && !doc.variables.length)) return;

  const modelGrid = document.createElement("div");
  modelGrid.className = "model-grid";
  doc.models.forEach((model, index) => {
    const card = document.createElement("div");
    card.className = "model-card";
    card.append(
      labeledInput("列名", model.header, (value) => {
        model.header = value;
        headerEdits[index] = value;
        renderPreview();
      }),
      labeledInput("被解释变量", model.dependent, (value) => {
        model.dependent = value;
        dependentEdits[index] = value;
        renderPreview();
      }),
    );
    modelGrid.append(card);
  });
  const modelActions = document.createElement("div");
  modelActions.className = "block-actions";
  modelActions.append(
    actionButton("添加一列", addModel),
    actionButton("删除最后一列", removeModel, doc.models.length < 2),
  );
  editor.append(modelGrid, modelActions);

  const scroll = document.createElement("div");
  scroll.className = "scroll";
  const table = document.createElement("table");
  table.className = "editor-table";
  const head = document.createElement("tr");
  ["显示名", ...doc.models.flatMap((model) => [`${model.header || "列"} 系数`, "括号", "星号"]), ""].forEach((text) => {
    const th = document.createElement("th");
    th.textContent = text;
    head.append(th);
  });
  table.append(head);
  doc.variables.forEach((variable, varIndex) => {
    const tr = document.createElement("tr");
    const nameCell = document.createElement("td");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = variable.display;
    nameInput.autocomplete = "off";
    nameInput.addEventListener("input", () => {
      variable.display = nameInput.value;
      nameEdits.set(variable.key, nameInput.value);
      renderPreview();
    });
    const original = document.createElement("span");
    original.className = "original";
    original.textContent = variable.originals.length ? `原文：${variable.originals.join(" / ")}` : "手工添加";
    nameCell.append(nameInput, original);
    tr.append(nameCell);
    variable.cells.forEach((cell) => {
      tr.append(
        inputCell(cell.coef, (value) => { cell.coef = value; renderPreview(); }),
        inputCell(cell.paren, (value) => { cell.paren = value; renderPreview(); }),
        inputCell(cell.stars, (value) => { cell.stars = value; renderPreview(); }),
      );
    });
    const removeCell = document.createElement("td");
    removeCell.append(actionButton("删除", () => {
      doc.variables.splice(varIndex, 1);
      renderEditor();
      renderPreview();
    }));
    tr.append(removeCell);
    table.append(tr);
  });
  const statTable = document.createElement("table");
  statTable.className = "stat-table";
  doc.stats.forEach((stat, statIndex) => {
    const tr = document.createElement("tr");
    tr.append(inputCell(stat.label, (value) => { stat.label = value; renderPreview(); }));
    stat.values.forEach((value, index) => {
      tr.append(inputCell(value, (next) => { stat.values[index] = next; renderPreview(); }));
    });
    const removeCell = document.createElement("td");
    removeCell.append(actionButton("删除", () => {
      doc.stats.splice(statIndex, 1);
      renderEditor();
      renderPreview();
    }));
    tr.append(removeCell);
    statTable.append(tr);
  });

  const rowActions = document.createElement("div");
  rowActions.className = "row-actions";
  rowActions.append(
    actionButton("添加变量", addVariable),
    actionButton("添加统计量", addStat),
  );
  scroll.append(table, statTable);
  editor.append(scroll, rowActions);
}

function labeledInput(label, value, onInput) {
  const wrap = document.createElement("label");
  wrap.textContent = label;
  const input = document.createElement("input");
  input.type = "text";
  input.value = value || "";
  input.autocomplete = "off";
  input.addEventListener("input", () => onInput(input.value));
  wrap.append(input);
  return wrap;
}

function inputCell(value, onInput) {
  const td = document.createElement("td");
  const input = document.createElement("input");
  input.type = "text";
  input.value = value || "";
  input.autocomplete = "off";
  input.addEventListener("input", () => onInput(input.value));
  td.append(input);
  return td;
}

function actionButton(text, onClick, disabled = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.disabled = disabled;
  button.addEventListener("click", onClick);
  return button;
}

function blankCells() {
  return doc.models.map(() => ({ coef: "", stars: "", paren: "" }));
}

function addVariable() {
  const key = `custom-${Date.now()}`;
  doc.variables.push({ key, originals: [], display: "", cells: blankCells() });
  renderEditor();
  renderPreview();
}

function addModel() {
  doc.models.push({ header: `(${doc.models.length + 1})`, dependent: "", seNote: "ordinary", statKind: null });
  doc.variables.forEach((variable) => variable.cells.push({ coef: "", stars: "", paren: "" }));
  doc.stats.forEach((stat) => stat.values.push(""));
  renderEditor();
  renderPreview();
}

function removeModel() {
  if (doc.models.length < 2) return;
  doc.models.pop();
  doc.variables.forEach((variable) => variable.cells.pop());
  doc.stats.forEach((stat) => stat.values.pop());
  headerEdits.pop();
  dependentEdits.pop();
  renderEditor();
  renderPreview();
}

function addStat() {
  doc.stats.push({
    key: `custom-stat-${Date.now()}`,
    label: "",
    values: doc.models.map(() => ""),
  });
  renderEditor();
  renderPreview();
}

copyButton.addEventListener("click", copyTable);
downloadButton.addEventListener("click", downloadDocx);
copyButton.disabled = true;
downloadButton.disabled = true;

async function copyTable() {
  if (!doc) return;
  const html = renderWordHtml(doc);
  const plain = renderPlain(doc);
  copyStatus.textContent = "";
  try {
    if (navigator.clipboard?.write && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      copyStatus.textContent = "已复制。在 Word 里粘贴，会成为表格。";
      return;
    }
  } catch {
    // The browser may refuse rich clipboard access. Fall through to plain text.
  }
  try {
    await navigator.clipboard.writeText(plain);
    copyStatus.textContent = "这个浏览器没有写入表格格式，已复制纯文本。也可以下载 .docx。";
  } catch {
    copyStatus.textContent = "复制没有成功。请下载 .docx，或选中上面的表手动复制。";
  }
}

function downloadDocx() {
  if (!doc) return;
  const bytes = buildDocx(doc);
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "回归结果三线表.docx";
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  copyStatus.textContent = "已开始下载 回归结果三线表.docx。";
}
