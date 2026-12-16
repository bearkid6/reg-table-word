import { tableRows } from "./render.js";
import { zipStore } from "./zip.js";

const encoder = new TextEncoder();

function xml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function border(tag, edge) {
  if (!edge) return `<w:${tag} w:val="nil"/>`;
  return `<w:${tag} w:val="single" w:sz="${edge}" w:space="0" w:color="000000"/>`;
}

function paragraph(text, { align = "center", bold = false, size = 21 } = {}) {
  const weight = bold ? "<w:b/>" : "";
  return `<w:p><w:pPr><w:jc w:val="${align}"/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:rPr>${weight}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
}

function cellXml(text, { align, width, top, bottom }) {
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/><w:tcBorders>${border("top", top)}${border("left", null)}${border("bottom", bottom)}${border("right", null)}</w:tcBorders><w:vAlign w:val="center"/></w:tcPr>${paragraph(text, { align, size: 21 })}</w:tc>`;
}

export function documentXml(doc) {
  const rows = tableRows(doc);
  const columns = Math.max(1, rows[0]?.cells.length || 1);
  const total = 9026;
  const first = Math.min(2600, Math.round(total * 0.28));
  const rest = Math.max(800, Math.floor((total - first) / Math.max(1, columns - 1)));
  const widths = rows[0]?.cells.map((_, index) => (index === 0 ? first : rest)) || [total];
  const headCount = rows.filter((row) => row.kind === "head").length;
  const last = rows.length - 1;
  const rowXml = rows.map((row, index) => {
    const isFirst = index === 0;
    const isLastHead = index === headCount - 1 && index !== last;
    const isLast = index === last;
    const cells = row.cells.map((cell, cellIndex) => cellXml(cell.text, {
      align: cell.align === "left" ? "left" : "center",
      width: widths[cellIndex] || rest,
      top: isFirst ? "12" : null,
      bottom: isLast ? "12" : (isLastHead ? "6" : null),
    })).join("");
    return `<w:tr>${cells}</w:tr>`;
  }).join("");
  const table = rows.length
    ? `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:jc w:val="center"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>${rowXml}</w:tbl>`
    : "";
  const title = paragraph(doc.title || "", { align: "center", bold: true, size: 24 });
  const gap = paragraph("", { size: 16 });
  const note = paragraph(doc.note || "", { align: "left", size: 18 });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${title}${gap}${table}${gap}${note}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

export function buildDocx(doc) {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  return zipStore([
    { name: "[Content_Types].xml", data: encoder.encode(contentTypes) },
    { name: "_rels/.rels", data: encoder.encode(rels) },
    { name: "word/document.xml", data: encoder.encode(documentXml(doc)) },
  ]);
}
