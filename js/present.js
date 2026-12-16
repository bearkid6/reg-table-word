import { defaultDisplayName, variableKey } from "./parse.js";

export const CN_LEVELS = [
  { star: "***", p: 0.01 },
  { star: "**", p: 0.05 },
  { star: "*", p: 0.1 },
];

export function starsFromP(p, levels = CN_LEVELS) {
  if (p == null || !Number.isFinite(Number(p))) return "";
  const value = Number(p);
  const ordered = [...levels].sort((a, b) => a.p - b.p);
  for (const level of ordered) {
    if (value < level.p) return level.star;
  }
  return "";
}

export function suggestParen(parsed) {
  const hasSe = parsed.models.some((model) => model.coefficients.some((coef) => coef.seText));
  const hasStat = parsed.models.some((model) => model.coefficients.some((coef) => coef.statText));
  if (hasSe) return "se";
  if (hasStat) return "stat";
  return "se";
}

export function present(parsed, options = {}) {
  const parenChoice = options.paren === "stat" ? "stat" : "se";
  const digits = options.digits == null || options.digits === "raw" ? null : Number(options.digits);
  const starMode = resolveStarMode(parsed, options.starMode || "auto");
  const warnings = [...(parsed.warnings || [])];
  const groups = new Map();
  const order = [];

  parsed.models.forEach((model) => {
    model.coefficients.forEach((coef) => {
      const key = variableKey(coef.name);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          originals: [],
          display: defaultDisplayName(coef.name),
          cells: parsed.models.map(() => ({ coef: "", stars: "", paren: "" })),
        });
        order.push(key);
      }
      const group = groups.get(key);
      if (!group.originals.includes(coef.name)) group.originals.push(coef.name);
    });
  });

  const intercept = groups.get("__intercept__");
  if (intercept && intercept.originals.length > 1) {
    warnings.push(`已把 ${intercept.originals.join("、")} 放在同一行「常数项」。若它们不是同一个常数项，请拆成两行。`);
  }

  const keys = order.filter((key) => key !== "__intercept__").concat(order.filter((key) => key === "__intercept__"));
  let missingParen = false;
  keys.forEach((key) => {
    const group = groups.get(key);
    parsed.models.forEach((model, modelIndex) => {
      const coef = model.coefficients.find((item) => variableKey(item.name) === key);
      if (!coef) return;
      const cell = group.cells[modelIndex];
      cell.coef = formatValue(coef.coef, coef.coefText, digits);
      cell.stars = starsFor(coef, starMode);
      const picked = pickParen(coef, parenChoice, parsed.parenKind, digits);
      cell.paren = picked.text;
      if (!picked.shown && (coef.coef != null || coef.seText || coef.statText || coef.parenText)) missingParen = true;
    });
  });

  if (missingParen && parsed.parenKind !== "unknown") {
    warnings.push(parenChoice === "se"
      ? "有的格子没有标准误，括号留空，没有用 t 值或 z 值代替。"
      : "有的格子没有 t 或 z 统计量，括号留空，没有用标准误代替。");
  }
  if (starMode === "p" && legendDiffers(parsed.starLegend)) {
    warnings.push("按 p 值重标使用 10%、5%、1%。原文星号说明是另一套阈值，表里的星号可能和原文不同。");
  }
  if (starMode === "p" && !parsed.models.some((model) => model.coefficients.some((coef) => coef.p != null && Number.isFinite(coef.p)))) {
    warnings.push("原文没有 p 值，无法按 p 值标星号，星号留空。");
  }

  const statDefs = [
    ["n", "观测值"],
    ["r2", "R²"],
    ["adjR2", "调整后 R²"],
    ["pseudoR2", "Pseudo R²"],
    ["f", "F 统计量"],
  ];
  const stats = [];
  for (const [key, label] of statDefs) {
    if (!parsed.models.some((model) => model.stats && model.stats[key])) continue;
    stats.push({
      key,
      label,
      values: parsed.models.map((model) => {
        const stat = model.stats?.[key];
        if (!stat) return "";
        if (key === "n" || digits == null) return stat.text;
        return formatValue(stat.value, stat.text, digits);
      }),
    });
  }
  (parsed.extraRows || []).forEach((extra, index) => {
    const values = parsed.models.map((_, modelIndex) => extra.values?.[modelIndex] || "");
    stats.push({ key: `extra-${index}`, label: extra.label, values });
  });

  const baseWarnings = (parsed.warnings || []).length;
  return {
    title: options.title || "表 1\u3000回归结果",
    note: buildNote({
      models: parsed.models,
      parenChoice,
      parenKind: parsed.parenKind,
      starMode,
      legend: parsed.starLegend,
    }),
    warnings,
    models: parsed.models.map((model, index) => ({
      header: model.header || `(${index + 1})`,
      dependent: model.dependent || "",
      seNote: model.seNote || "ordinary",
      statKind: model.statKind || null,
    })),
    variables: keys.map((key) => groups.get(key)),
    stats,
    starMode,
    parenChoice,
    uncertain: Boolean(parsed.uncertain) || warnings.length > baseWarnings,
  };
}

export function buildNote({ models, parenChoice, parenKind, starMode, legend }) {
  const parts = [parenSentence(models, parenChoice, parenKind)];
  const stars = starSentence(starMode, legend, models);
  if (stars) parts.push(stars);
  return `注：${parts.join("。")}。`;
}

function resolveStarMode(parsed, starMode) {
  if (starMode === "source" || starMode === "p" || starMode === "none") return starMode;
  const hasStars = parsed.models.some((model) => model.coefficients.some((coef) => coef.stars));
  const hasP = parsed.models.some((model) => model.coefficients.some((coef) => coef.p != null && Number.isFinite(coef.p)));
  if (hasStars) return "source";
  if (hasP) return "p";
  return "none";
}

function starsFor(coef, mode) {
  if (mode === "source") return coef.stars || "";
  if (mode === "p") return starsFromP(coef.p);
  return "";
}

function pickParen(coef, choice, parenKind, digits) {
  if (choice === "se") {
    if (coef.seText) return { text: formatValue(coef.se, coef.seText, digits), shown: true };
    if ((parenKind === "se" || parenKind === "unknown") && coef.parenText) {
      return { text: formatValue(null, coef.parenText, digits), shown: true };
    }
    return { text: "", shown: false };
  }
  if (coef.statText) return { text: formatValue(coef.stat, coef.statText, digits), shown: true };
  if ((parenKind === "t" || parenKind === "z" || parenKind === "unknown") && coef.parenText) {
    return { text: formatValue(null, coef.parenText, digits), shown: true };
  }
  return { text: "", shown: false };
}

function formatValue(value, text, digits) {
  const raw = text || "";
  if (digits == null || !Number.isFinite(digits)) return raw;
  const numeric = Number.isFinite(value) ? value : Number(String(raw).replace(/,/g, ""));
  if (!Number.isFinite(numeric)) return raw;
  return numeric.toFixed(digits);
}

function parenSentence(models, choice, parenKind) {
  if (parenKind === "unknown") {
    return choice === "se"
      ? "括号内数字来自原文，程序未能确认它们是标准误，表注按标准误书写，数字没有改写"
      : "括号内数字来自原文，程序未能确认它们是 t 统计量，表注按 t 统计量书写，数字没有改写";
  }
  if (choice === "stat") {
    const kinds = new Set(models.map((model) => model.statKind).filter(Boolean));
    if (kinds.size === 1 && kinds.has("z")) return "括号内为 z 统计量";
    if (kinds.has("z") && kinds.has("t")) return "括号内为 t 或 z 统计量";
    return "括号内为 t 统计量";
  }
  const kinds = new Set(models.map((model) => model.seNote || "ordinary"));
  if (kinds.size <= 1) return `括号内为${sePhrase(models[0]?.seNote)}`;
  return models.map((model, index) => `第 ${model.header || index + 1} 列括号内为${sePhrase(model.seNote)}`).join("，");
}

function sePhrase(note) {
  if (note === "robust") return "稳健标准误";
  if (note === "cluster") return "聚类稳健标准误";
  return "标准误";
}

function starSentence(mode, legend, models) {
  const anyStars = models.some((model) => model.coefficients.some((coef) => coef.stars));
  if (mode === "p") return "***、** 和 * 分别表示在 1%、5% 和 10% 的水平上显著";
  if (mode === "none") return "未标注显著性星号";
  if (legend && legend.length) {
    const ordered = [...legend].sort((a, b) => a.star.length - b.star.length);
    const bits = ordered.map((level) => `${level.star} 为 p<${level.text}`).join("，");
    return `星号沿用原文（${bits}）`;
  }
  if (anyStars) return "星号沿用原文，原文未说明显著性水平";
  return "原文没有星号，未另行添加";
}

function legendDiffers(legend) {
  if (!legend || !legend.length) return false;
  const expected = { "*": 0.1, "**": 0.05, "***": 0.01 };
  if (legend.length !== 3) return true;
  return legend.some((level) => expected[level.star] == null || Math.abs(expected[level.star] - level.p) > 1e-9);
}
