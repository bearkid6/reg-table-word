export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function tableRows(doc) {
  const models = doc.models || [];
  const showDependent = models.some((model) => String(model.dependent || "").trim());
  const rows = [{
    kind: "head",
    cells: [
      { text: "变量", align: "left" },
      ...models.map((model) => ({ text: model.header || "", align: "center" })),
    ],
  }];
  if (showDependent) {
    rows.push({
      kind: "head",
      cells: [
        { text: "", align: "left" },
        ...models.map((model) => ({ text: model.dependent || "", align: "center" })),
      ],
    });
  }
  const anyParen = (doc.variables || []).some((variable) => variable.cells.some((cell) => String(cell.paren || "").trim()));
  for (const variable of doc.variables || []) {
    rows.push({
      kind: "coef",
      cells: [
        { text: variable.display || "", align: "left" },
        ...variable.cells.map((cell) => ({
          text: `${cell.coef || ""}${cell.stars || ""}`,
          align: "center",
        })),
      ],
    });
    if (anyParen) {
      rows.push({
        kind: "paren",
        cells: [
          { text: "", align: "left" },
          ...variable.cells.map((cell) => ({
            text: String(cell.paren || "").trim() ? `(${cell.paren})` : "",
            align: "center",
          })),
        ],
      });
    }
  }
  for (const stat of doc.stats || []) {
    rows.push({
      kind: "stat",
      cells: [
        { text: stat.label || "", align: "left" },
        ...models.map((_, index) => ({ text: stat.values?.[index] || "", align: "center" })),
      ],
    });
  }
  return rows;
}

export function renderWordHtml(doc) {
  const rows = tableRows(doc);
  const headCount = rows.filter((row) => row.kind === "head").length;
  const last = rows.length - 1;
  const body = rows.map((row, index) => {
    const isFirst = index === 0;
    const isLastHead = index === headCount - 1;
    const isLast = index === last;
    return `<tr>${row.cells.map((cell) => {
      const bottom = isLast
        ? "border-bottom:1.5pt solid #000000"
        : (isLastHead ? "border-bottom:0.75pt solid #000000" : "border-bottom:none");
      const top = isFirst ? "border-top:1.5pt solid #000000" : "border-top:none";
      const align = cell.align === "left" ? "left" : "center";
      return `<td style="${top};${bottom};border-left:none;border-right:none;padding:2pt 6pt;font-family:'Times New Roman','宋体',serif;font-size:10.5pt;text-align:${align};">${escapeHtml(cell.text)}</td>`;
    }).join("")}</tr>`;
  }).join("");
  const title = escapeHtml(doc.title || "");
  const note = escapeHtml(doc.note || "").replace(/\n/g, "<br>");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><!--StartFragment--><p style="text-align:center;font-family:'Times New Roman','宋体',serif;font-size:10.5pt;font-weight:bold;margin:0 0 6pt;">${title}</p><table style="border-collapse:collapse;border:none;">${body}</table><p style="font-family:'Times New Roman','宋体',serif;font-size:9pt;margin:6pt 0 0;">${note}</p><!--EndFragment--></body></html>`;
}

export function renderPlain(doc) {
  const rows = tableRows(doc);
  const lines = [doc.title || "", ""];
  for (const row of rows) lines.push(row.cells.map((cell) => cell.text).join("\t"));
  lines.push("", doc.note || "");
  return lines.join("\n");
}
