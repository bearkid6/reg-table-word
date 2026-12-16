import assert from "node:assert/strict";
import test from "node:test";
import { buildDocx, documentXml } from "../js/docx.js";
import { EXAMPLE_TEXT } from "../js/example.js";
import { parseRegressionText } from "../js/parse.js";
import { present } from "../js/present.js";
import { readZipStore } from "../js/zip.js";

test("docx is a stored zip whose table rules are horizontal only", () => {
  const doc = present(parseRegressionText(EXAMPLE_TEXT), { paren: "se", starMode: "p" });
  const xml = documentXml(doc);
  assert.match(xml, /宋体/);
  assert.match(xml, /\.8423077\*\*\*/);
  assert.match(xml, /w:sz="12"/);
  assert.match(xml, /w:sz="6"/);
  assert.equal(xml.includes("9.999"), false);
  assert.equal((xml.match(/w:left w:val="nil"/g) || []).length > 0, true);
  assert.equal(xml.includes('w:left w:val="single"'), false);
  assert.equal(xml.includes('w:insideV w:val="single"'), false);

  const bytes = buildDocx(doc);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const files = readZipStore(bytes);
  const stored = new TextDecoder().decode(files.get("word/document.xml"));
  assert.match(stored, /观测值/);
  assert.match(stored, /\.2110451/);
  assert.match(new TextDecoder().decode(files.get("[Content_Types].xml")), /wordprocessingml/);
});
