import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXAMPLE_TEXT } from "../js/example.js";
import { parseNumericToken, parseRegressionText } from "../js/parse.js";

const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const read = (name) => fs.readFileSync(path.join(fixtureDir, name), "utf8");
const byName = (model, name) => model.coefficients.find((coef) => coef.name === name);

test("parses numbers, stars, and scientific notation without inventing text", () => {
  const starred = parseNumericToken("0.842***");
  assert.equal(starred.value, 0.842);
  assert.equal(starred.text, "0.842");
  assert.equal(starred.stars, "***");
  const sci = parseNumericToken("1.25E-03");
  assert.equal(sci.value, 0.00125);
  assert.equal(sci.text, "1.25E-03");
  const paren = parseNumericToken("(0.211)");
  assert.equal(paren.text, "0.211");
  assert.equal(parseNumericToken("not_a_number").invalid, true);
});

test("parses an EViews equation and ignores residual statistics", () => {
  const parsed = parseRegressionText(read("eviews.txt"));
  assert.equal(parsed.source, "eviews");
  assert.equal(parsed.uncertain, false);
  assert.equal(parsed.models.length, 1);
  const model = parsed.models[0];
  assert.equal(model.dependent, "REVENUE");
  assert.equal(model.seNote, "ordinary");
  assert.equal(model.statKind, "t");
  assert.equal(model.stats.n.text, "120");
  assert.equal(model.stats.r2.text, "0.284410");
  assert.equal(model.stats.adjR2.text, "0.265903");
  assert.equal(model.stats.f.text, "15.37622");
  const logAd = byName(model, "LOG(AD)");
  assert.equal(logAd.coefText, "0.318820");
  assert.equal(logAd.seText, "0.102244");
  assert.equal(logAd.statText, "3.118200");
  assert.equal(logAd.pText, "0.0023");
  const tiny = byName(model, "TINY");
  assert.equal(tiny.coefText, "1.25E-03");
  assert.equal(tiny.seText, "4.00E-04");
  const names = model.coefficients.map((coef) => coef.name);
  assert.deepEqual(names, ["C", "LOG(AD)", "AD", "SIZE", "LEV", "TINY"]);
  assert.ok(model.coefficients.every((coef) => coef.coef !== 1.233904));
  assert.ok(model.coefficients.every((coef) => coef.coef !== 6.13e9));
  assert.notEqual(model.stats.f.text, "0.000000");
});

test("marks EViews White standard errors as robust", () => {
  const parsed = parseRegressionText(read("eviews-white.txt"));
  assert.equal(parsed.models[0].seNote, "robust");
  assert.equal(parsed.uncertain, false);
  assert.equal(byName(parsed.models[0], "AD").seText, "0.200000");
});

test("parses current Stata regress headers", () => {
  const parsed = parseRegressionText(read("stata-new.txt"));
  assert.equal(parsed.source, "stata");
  assert.equal(parsed.uncertain, false);
  const model = parsed.models[0];
  assert.equal(model.dependent, "score");
  assert.equal(model.seNote, "ordinary");
  assert.equal(model.stats.n.text, "80");
  assert.equal(model.stats.r2.text, "0.1342");
  assert.equal(model.stats.adjR2.text, "0.1231");
  assert.equal(model.stats.f.text, "12.10");
  assert.equal(byName(model, "hours").coefText, ".3841206");
  assert.equal(byName(model, "hours").seText, ".1104561");
  assert.equal(byName(model, "hours").statText, "3.48");
  assert.equal(byName(model, "hours").pText, "0.001");
  assert.equal(byName(model, "_cons").coefText, "12.44107");
});

test("keeps Stata factor-variable names", () => {
  const parsed = parseRegressionText(read("stata-factor.txt"));
  assert.equal(parsed.uncertain, false);
  assert.equal(byName(parsed.models[0], "1.industry").coefText, ".2201844");
  assert.equal(parsed.models[0].stats.n, undefined);
});

test("parses the fictional two-model example without mixing robust flags", () => {
  const parsed = parseRegressionText(EXAMPLE_TEXT);
  assert.equal(parsed.source, "stata");
  assert.equal(parsed.uncertain, false);
  assert.equal(parsed.models.length, 2);
  assert.equal(parsed.models[0].seNote, "ordinary");
  assert.equal(parsed.models[1].seNote, "robust");
  assert.equal(parsed.models[0].dependent, "revenue");
  assert.equal(parsed.models[1].stats.n.text, "126");
  assert.equal(parsed.models[0].stats.f.text, "28.40");
  assert.equal(parsed.models[1].stats.adjR2.text, "0.3248");
  assert.equal(byName(parsed.models[0], "lev"), undefined);
  assert.equal(byName(parsed.models[1], "lev").coefText, "-.4015520");
  assert.equal(byName(parsed.models[1], "lev").statText, "-2.35");
  assert.equal(byName(parsed.models[0], "ad").seText, ".2110451");
});

test("detects robust and clustered Stata standard errors", () => {
  const robust = parseRegressionText(read("stata-robust.txt"));
  assert.equal(robust.models[0].seNote, "robust");
  assert.equal(robust.models[0].stats.n.text, "128");
  assert.equal(byName(robust.models[0], "size").pText, "0.087");
  const cluster = parseRegressionText(read("stata-cluster.txt"));
  assert.equal(cluster.models[0].seNote, "cluster");
  assert.equal(byName(cluster.models[0], "ad").coefText, ".5100000");
  assert.equal(byName(cluster.models[0], "ad").seText, ".1524000");
});

test("parses an esttab table and keeps a gap in the right column", () => {
  const parsed = parseRegressionText(read("esttab-se.txt"));
  assert.equal(parsed.source, "grid");
  assert.equal(parsed.uncertain, false);
  assert.equal(parsed.parenKind, "se");
  assert.equal(parsed.models.length, 2);
  assert.equal(parsed.models[0].dependent, "revenue");
  assert.equal(parsed.models[1].seNote, "ordinary");
  const firstAd = byName(parsed.models[0], "ad");
  assert.equal(firstAd.coefText, "0.842");
  assert.equal(firstAd.stars, "***");
  assert.equal(firstAd.seText, "0.211");
  assert.equal(firstAd.statText, null);
  assert.equal(byName(parsed.models[0], "lev"), undefined);
  assert.equal(byName(parsed.models[1], "lev").coefText, "-0.402");
  assert.equal(byName(parsed.models[1], "lev").seText, "0.171");
  assert.equal(byName(parsed.models[1], "lev").stars, "**");
  assert.equal(parsed.models[0].stats.n.text, "128");
  assert.equal(parsed.models[1].stats.r2.text, "0.341");
  assert.equal(parsed.models[0].stats.adjR2.text, "0.301");
  assert.equal(parsed.extraRows[0].label, "行业固定效应");
  assert.deepEqual(parsed.extraRows[0].values, ["否", "是"]);
  assert.deepEqual(parsed.starLegend.map((level) => level.text), ["0.1", "0.05", "0.01"]);
});

test("does not decide what unlabeled parentheses mean", () => {
  const parsed = parseRegressionText(read("esttab-unknown.txt"));
  assert.equal(parsed.parenKind, "unknown");
  assert.equal(parsed.uncertain, true);
  assert.match(parsed.warnings.join("\n"), /未能从原文判断/);
  const ad = byName(parsed.models[0], "ad");
  assert.equal(ad.coefText, "0.842");
  assert.equal(ad.seText, null);
  assert.equal(ad.statText, null);
  assert.equal(ad.parenText, "0.211");
});

test("keeps esttab t statistics out of the standard-error slot", () => {
  const parsed = parseRegressionText(read("esttab-t.txt"));
  assert.equal(parsed.parenKind, "t");
  assert.equal(parsed.uncertain, false);
  const ad = byName(parsed.models[0], "ad");
  assert.equal(ad.coefText, "0.842");
  assert.equal(ad.statText, "3.99");
  assert.equal(ad.seText, null);
  assert.equal(parsed.starLegend[2].text, "0.001");
});

test("parses a wide CSV, including parenthesis rows and model statistics", () => {
  const parsed = parseRegressionText(read("wide.csv"));
  assert.equal(parsed.source, "csv");
  assert.equal(parsed.models.length, 2);
  assert.equal(byName(parsed.models[0], "ad").stars, "***");
  assert.equal(byName(parsed.models[0], "ad").parenText, "0.211");
  assert.equal(byName(parsed.models[1], "size").parenText, "0.080");
  assert.equal(parsed.models[0].stats.n.text, "128");
  assert.equal(parsed.models[1].stats.r2.text, "0.341");
  assert.equal(parsed.models[0].stats.adjR2.text, "0.301");
  assert.equal(parsed.models[1].stats.f.text, "21.55");
});

test("parses a long CSV into side-by-side models", () => {
  const parsed = parseRegressionText(read("long.csv"));
  assert.equal(parsed.source, "csv");
  assert.equal(parsed.uncertain, false);
  assert.deepEqual(parsed.models.map((model) => model.header), ["(1)", "(2)"]);
  assert.equal(byName(parsed.models[0], "size").seText, "0.074");
  assert.equal(byName(parsed.models[0], "size").statText, "2.11");
  assert.equal(byName(parsed.models[0], "size").pText, "0.037");
  assert.equal(byName(parsed.models[1], "lev").coefText, "-0.402");
  assert.equal(byName(parsed.models[0], "lev"), undefined);
});

test("parses quoted CSV fields that contain commas", () => {
  const parsed = parseRegressionText(read("quoted.csv"));
  assert.equal(parsed.models.length, 1);
  assert.equal(byName(parsed.models[0], "广告,投入").coefText, "0.842");
  assert.equal(byName(parsed.models[0], "广告,投入").seText, "0.211");
  assert.equal(byName(parsed.models[0], "企业规模").coefText, "0.156");
});

test("skips an unreadable coefficient instead of inventing one", () => {
  const parsed = parseRegressionText(read("bad-line.txt"));
  assert.equal(parsed.uncertain, true);
  assert.match(parsed.warnings.join("\n"), /not_a_number/);
  const names = parsed.models[0].coefficients.map((coef) => coef.name);
  assert.deepEqual(names, ["C", "SIZE"]);
  assert.equal(byName(parsed.models[0], "AD"), undefined);
  assert.equal(parsed.models[0].stats.n.text, "40");
  assert.equal(parsed.models[0].stats.f.text, "4.625000");
});

test("reports a coefficient that disagrees with its standard error and t statistic", () => {
  const parsed = parseRegressionText(read("inconsistent.txt"));
  assert.equal(parsed.uncertain, true);
  assert.match(parsed.warnings.join("\n"), /不一致/);
  assert.equal(byName(parsed.models[0], "X").coefText, "1.000000");
  assert.equal(byName(parsed.models[0], "X").seText, "1.000000");
  assert.equal(byName(parsed.models[0], "X").statText, "5.000000");
});

test("does not turn prose that mentions a number into a coefficient", () => {
  const parsed = parseRegressionText(read("prose.txt"));
  assert.equal(parsed.source, "none");
  assert.equal(parsed.models.length, 0);
  assert.equal(parsed.uncertain, true);
  assert.match(parsed.warnings.join("\n"), /没有生成系数/);
});
