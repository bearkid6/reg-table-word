import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXAMPLE_TEXT } from "../js/example.js";
import { parseRegressionText } from "../js/parse.js";
import { present, starsFromP, suggestParen } from "../js/present.js";
import { renderPlain, renderWordHtml, tableRows } from "../js/render.js";

const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(fixtureDir, name), "utf8");
const cell = (doc, variable, model) => doc.variables.find((item) => item.display === variable || item.originals.includes(variable)).cells[model];

test("a Stata z column stays a z statistic and pseudo R² is not called R²", () => {
  const text = `
Logistic regression                                     Number of obs     =        80
                                                        Pseudo R2         =     0.2100
------------------------------------------------------------------------------
     choice | Coefficient  Std. err.      z    P>|z|     [95% conf. interval]
-------------+----------------------------------------------------------------
       price |   .1500000   .0500000     3.00   0.003     .0520000    .2480000
       _cons |  -1.200000   .4000000    -3.00   0.003    -1.984000   -.4160000
------------------------------------------------------------------------------
`;
  const parsed = parseRegressionText(text);
  assert.equal(parsed.models[0].statKind, "z");
  assert.equal(parsed.models[0].stats.n.text, "80");
  assert.equal(parsed.models[0].stats.pseudoR2.text, "0.2100");
  assert.equal(parsed.models[0].stats.r2, undefined);
  assert.equal(parsed.models[0].coefficients[0].statText, "3.00");
  const doc = present(parsed, { paren: "stat", starMode: "p" });
  assert.equal(cell(doc, "price", 0).paren, "3.00");
  assert.equal(cell(doc, "price", 0).stars, "***");
  assert.match(doc.note, /z 统计量/);
  const asSe = present(parsed, { paren: "se", starMode: "none" });
  assert.equal(cell(asSe, "price", 0).paren, ".0500000");
});

test("stars use the 10, 5, and 1 percent cutoffs", () => {
  assert.equal(starsFromP(0.009), "***");
  assert.equal(starsFromP(0.01), "**");
  assert.equal(starsFromP(0.049), "**");
  assert.equal(starsFromP(0.05), "*");
  assert.equal(starsFromP(0.099), "*");
  assert.equal(starsFromP(0.1), "");
  assert.equal(starsFromP(null), "");
});

test("the example becomes a three-line table with computed stars and a mixed note", () => {
  const parsed = parseRegressionText(EXAMPLE_TEXT);
  assert.equal(suggestParen(parsed), "se");
  const doc = present(parsed, { paren: "se", starMode: "auto" });
  assert.equal(doc.uncertain, false);
  assert.deepEqual(doc.variables.map((variable) => variable.display), ["ad", "size", "lev", "常数项"]);
  assert.equal(cell(doc, "ad", 0).coef, ".8423077");
  assert.equal(cell(doc, "ad", 0).paren, ".2110451");
  assert.equal(cell(doc, "ad", 0).stars, "***");
  assert.equal(cell(doc, "size", 0).stars, "**");
  assert.equal(cell(doc, "lev", 0).coef, "");
  assert.equal(cell(doc, "lev", 0).paren, "");
  assert.equal(cell(doc, "size", 1).stars, "*");
  assert.equal(cell(doc, "lev", 1).stars, "**");
  assert.match(doc.note, /第 \(1\) 列括号内为标准误/);
  assert.match(doc.note, /第 \(2\) 列括号内为稳健标准误/);
  assert.match(doc.note, /1%、5% 和 10%/);
  const stat = tableRows(doc).find((row) => row.cells[0].text === "观测值");
  assert.deepEqual(stat.cells.slice(1).map((item) => item.text), ["128", "126"]);
});

test("switching to t statistics does not reuse standard errors", () => {
  const parsed = parseRegressionText(EXAMPLE_TEXT);
  const doc = present(parsed, { paren: "stat", starMode: "none" });
  assert.equal(cell(doc, "ad", 0).paren, "3.99");
  assert.equal(cell(doc, "ad", 0).stars, "");
  assert.doesNotMatch(cell(doc, "ad", 0).paren, /211/);
  assert.match(doc.note, /t 统计量/);
  assert.match(doc.note, /未标注显著性星号/);
});

test("an esttab standard-error table cannot be relabeled as t values", () => {
  const parsed = parseRegressionText(read("esttab-se.txt"));
  const asSe = present(parsed, { paren: "se" });
  assert.equal(cell(asSe, "ad", 0).paren, "0.211");
  assert.equal(cell(asSe, "ad", 0).stars, "***");
  assert.match(asSe.note, /标准误/);
  assert.match(asSe.note, /p<0\.1/);
  const asT = present(parsed, { paren: "stat" });
  assert.equal(cell(asT, "ad", 0).paren, "");
  assert.match(asT.warnings.join("\n"), /没有 t 或 z 统计量/);
  const rows = tableRows(asSe);
  assert.equal(rows.find((row) => row.kind === "coef").cells[1].text, "0.842***");
  assert.equal(rows.find((row) => row.kind === "paren").cells[1].text, "(0.211)");
  assert.equal(rows.find((row) => row.cells[0].text === "行业固定效应").cells[2].text, "是");
});

test("unknown parentheses stay as written for either note", () => {
  const parsed = parseRegressionText(read("esttab-unknown.txt"));
  const asSe = present(parsed, { paren: "se" });
  const asT = present(parsed, { paren: "stat" });
  assert.equal(cell(asSe, "ad", 0).paren, "0.211");
  assert.equal(cell(asT, "ad", 0).paren, "0.211");
  assert.match(asSe.note, /未能确认它们是标准误/);
  assert.match(asT.note, /未能确认它们是 t 统计量/);
  assert.equal(asSe.warnings.some((warning) => /换算/.test(warning)), true);
});

test("recomputing stars warns when the pasted legend uses other cutoffs", () => {
  const parsed = parseRegressionText(read("esttab-t.txt"));
  const source = present(parsed, { paren: "stat", starMode: "source" });
  assert.equal(cell(source, "ad", 0).stars, "***");
  assert.equal(cell(source, "ad", 0).paren, "3.99");
  assert.match(source.note, /p<0\.001/);
  const recomputed = present(parsed, { paren: "stat", starMode: "p" });
  assert.equal(cell(recomputed, "ad", 0).stars, "");
  assert.match(recomputed.warnings.join("\n"), /另一套阈值/);
  const asSe = present(parsed, { paren: "se", starMode: "source" });
  assert.equal(cell(asSe, "ad", 0).paren, "");
});

test("digits rewrite display text and leave the parsed source alone", () => {
  const parsed = parseRegressionText(EXAMPLE_TEXT);
  const doc = present(parsed, { paren: "se", digits: 3, starMode: "p" });
  assert.equal(cell(doc, "ad", 0).coef, "0.842");
  assert.equal(cell(doc, "ad", 0).paren, "0.211");
  assert.equal(parsed.models[0].coefficients[0].coefText, ".8423077");
});

test("word html escapes text and draws only horizontal rules", () => {
  const doc = present(parseRegressionText(EXAMPLE_TEXT), { paren: "se" });
  assert.match(doc.title, /表 1\u3000回归结果/);
  doc.variables[0].display = "a<b>&c";
  const html = renderWordHtml(doc);
  assert.match(html, /a&lt;b&gt;&amp;c/);
  assert.match(html, /border-top:1\.5pt solid #000000/);
  assert.match(html, /border-bottom:0\.75pt solid #000000/);
  assert.match(html, /border-bottom:1\.5pt solid #000000/);
  assert.equal(html.includes("border-left:solid"), false);
  assert.match(html, /\.8423077\*\*\*/);
  assert.match(renderPlain(doc), /观测值\t128\t126/);
});
