// Parsers for regression text. They copy numbers that are printed in the
// source and leave a cell empty when a figure is missing or unreadable.

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function parseNumericToken(raw) {
  if (raw == null) return { value: null, text: "", stars: "", invalid: true };
  let s = normalizeWidth(String(raw).trim());
  if (s === "" || s === "." || s === "—" || s === "-") {
    return { value: null, text: "", stars: "", missing: true, invalid: false };
  }
  let stars = "";
  const starMatch = s.match(/(\*+|†|\+)$/);
  if (starMatch) {
    stars = starMatch[1];
    s = s.slice(0, -starMatch[1].length).trim();
  }
  const wrapped = s.match(/^[（(\[]\s*([^()（）\[\]]+?)\s*[）)\]]$/);
  if (wrapped) s = wrapped[1].trim();
  s = s.replace(/,/g, "");
  if (!NUMBER_RE.test(s)) {
    return { value: null, text: String(raw).trim(), stars, invalid: true };
  }
  return { value: Number(s), text: s, stars, invalid: false };
}

function normalizeWidth(s) {
  return s
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFF10 + 0x30))
    .replace(/\uFF0E/g, ".")
    .replace(/[\u2212\u2013\u2014\uFF0D]/g, "-")
    .replace(/\uFF0B/g, "+");
}

function numStat(text) {
  if (text == null) return null;
  const tok = parseNumericToken(String(text).replace(/,/g, ""));
  if (tok.invalid || tok.value == null) return null;
  return { value: tok.value, text: tok.text };
}

function emptyResult(source, sourceLabel) {
  return {
    source,
    sourceLabel,
    uncertain: false,
    warnings: [],
    parenKind: null,
    starLegend: null,
    models: [],
    extraRows: [],
  };
}

function fail(message) {
  const result = emptyResult("none", "未识别");
  result.uncertain = true;
  result.warnings = [message];
  return result;
}

export function parseRegressionText(input) {
  const text = String(input ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  if (!text.trim()) return fail("请先粘贴回归输出或导入 CSV。");

  const eviews = tryEviews(text);
  if (eviews) return finish(eviews);
  const stata = tryStata(text);
  if (stata) return finish(stata);
  const delimited = tryDelimited(text);
  if (delimited) return finish(delimited);
  const grid = tryPublication(text);
  if (grid) return finish(grid);
  return fail("未能识别为 EViews 方程输出、Stata 回归结果或表格，没有生成系数。");
}

function finish(result) {
  for (const model of result.models) {
    for (const coef of model.coefficients) {
      if (coef.coef == null || coef.se == null || coef.stat == null || coef.se === 0) continue;
      const implied = coef.coef / coef.se;
      const diff = Math.abs(implied - coef.stat);
      const scale = Math.max(Math.abs(coef.stat), 0.5);
      if (diff > 0.2 && diff / scale > 0.15) {
        result.warnings.push(
          `变量 ${coef.name} 的 t/z 值与“系数÷标准误”不一致（原文 ${coef.statText}，系数÷标准误约为 ${implied.toFixed(2)}）。两列都按原文保留。`,
        );
        result.uncertain = true;
      }
    }
  }
  if (!result.models.some((model) => model.coefficients.length)) {
    result.uncertain = true;
    if (!result.warnings.length) {
      result.warnings.push("没有读到系数，没有生成数字。");
    }
  }
  return result;
}

function isInterceptName(name) {
  const s = String(name ?? "").trim();
  if (s === "C" || s === "_cons" || s === "常数项") return true;
  const lower = s.toLowerCase();
  return lower === "_cons" || lower === "cons" || lower === "constant" || lower === "intercept";
}

export function variableKey(name) {
  return isInterceptName(name) ? "__intercept__" : String(name ?? "").trim();
}

export function defaultDisplayName(name) {
  return isInterceptName(name) ? "常数项" : String(name ?? "").trim();
}

function blankCoef(name) {
  return {
    name,
    coef: null,
    coefText: "",
    stars: "",
    se: null,
    seText: null,
    stat: null,
    statText: null,
    statKind: null,
    p: null,
    pText: null,
    parenText: null,
  };
}

function isEviewsHeader(line) {
  return /variable/i.test(line)
    && /coefficient/i.test(line)
    && /std\.?\s*error/i.test(line)
    && /(?:t|z)-statistic/i.test(line);
}

function isEviewsStatLine(line) {
  return /^\s*(R-squared|Adjusted R-squared|S\.E\. of regression|Sum squared resid|Log likelihood|F-statistic|Prob\(F-statistic\)|Mean dependent var|S\.D\. dependent var|Akaike|Schwarz|Hannan-Quinn|Durbin-Watson)/i.test(line);
}

function tryEviews(text) {
  if (![...text.split("\n")].some(isEviewsHeader)) return null;
  const chunks = /^\s*Dependent Variable\s*:/im.test(text)
    ? text.split(/(?=^\s*Dependent Variable\s*:)/im).filter((chunk) => chunk.trim())
    : [text];
  const result = emptyResult("eviews", "EViews 方程输出");
  result.parenKind = null;
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const headerIdx = lines.findIndex(isEviewsHeader);
    if (headerIdx < 0) {
      result.warnings.push("有一段文字像 EViews 输出，但没有系数表头，已跳过。");
      result.uncertain = true;
      continue;
    }
    const header = lines[headerIdx];
    const statKind = /z-statistic/i.test(header) ? "z" : "t";
    const preamble = lines.slice(0, headerIdx).join("\n");
    const coefficients = [];
    let cursor = headerIdx + 1;
    for (; cursor < lines.length; cursor += 1) {
      const line = lines[cursor];
      if (!line.trim()) {
        if (coefficients.length) {
          cursor += 1;
          break;
        }
        continue;
      }
      if (isEviewsStatLine(line) || /^\s*Dependent Variable\s*:/i.test(line)) break;
      if (isEviewsHeader(line)) continue;
      const parsed = parseEviewsCoefLine(line);
      if (parsed.type === "coef") {
        parsed.coef.statKind = statKind;
        coefficients.push(parsed.coef);
      } else if (parsed.type === "bad") {
        result.warnings.push(`有一行看起来像系数，但数字无法识别，已跳过：${clip(line)}`);
        result.uncertain = true;
      }
    }
    if (!coefficients.length) {
      result.warnings.push("识别到 EViews 系数表头，但没有读到系数行。");
      result.uncertain = true;
      continue;
    }
    const after = lines.slice(cursor).join("\n");
    const block = `${preamble}\n${after}`;
    const dependent = (preamble.match(/Dependent Variable:\s*(.+)/i) || [])[1];
    result.models.push({
      header: `(${result.models.length + 1})`,
      dependent: dependent ? dependent.trim() : null,
      seNote: detectEviewsSe(block),
      statKind,
      coefficients,
      stats: extractEviewsStats(block),
    });
  }
  return result.models.length ? result : null;
}

function parseEviewsCoefLine(line) {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length < 5) return { type: "bad" };
  const name = tokens.slice(0, -4).join(" ");
  if (!name || /^(variable|coefficient)$/i.test(name)) return { type: "skip" };
  const coef = parseNumericToken(tokens[tokens.length - 4]);
  const se = parseNumericToken(tokens[tokens.length - 3]);
  const stat = parseNumericToken(tokens[tokens.length - 2]);
  const p = parseNumericToken(tokens[tokens.length - 1]);
  if (coef.invalid || se.invalid || stat.invalid || p.invalid) return { type: "bad" };
  return {
    type: "coef",
    coef: {
      ...blankCoef(name),
      coef: coef.value,
      coefText: coef.text,
      stars: coef.stars || "",
      se: se.value,
      seText: se.text,
      stat: stat.value,
      statText: stat.text,
      p: p.value,
      pText: p.text,
    },
  };
}

function extractEviewsStats(block) {
  const stats = {};
  const n = block.match(/Included observations:\s*([0-9][0-9,]*)/i);
  const r2 = block.match(/(?:^|\n)\s*R-squared\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/i);
  const adj = block.match(/Adjusted R-squared\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/i);
  const f = block.match(/(?:^|\n)\s*F-statistic\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/i);
  if (n) stats.n = numStat(n[1]);
  if (r2) stats.r2 = numStat(r2[1]);
  if (adj) stats.adjR2 = numStat(adj[1]);
  if (f) stats.f = numStat(f[1]);
  return stats;
}

function detectEviewsSe(block) {
  if (/white heteroskedasticity-consistent|huber-white|newey-west|hac standard errors/i.test(block)) {
    return "robust";
  }
  return "ordinary";
}

function isStataHeader(line) {
  const flat = line.replace(/\|/g, " ");
  return /coef(?:ficient)?\.?/i.test(flat)
    && /std\.?\s*err\.?/i.test(flat)
    && /P>\s*[tz]\b/i.test(flat);
}

function tryStata(text) {
  const lines = text.split("\n");
  const headers = [];
  lines.forEach((line, index) => {
    if (isStataHeader(line)) headers.push(index);
  });
  if (!headers.length) return null;
  const result = emptyResult("stata", "Stata 回归输出");
  let cursor = 0;
  headers.forEach((headerIdx) => {
    const preamble = lines.slice(cursor, headerIdx).join("\n");
    const header = lines[headerIdx];
    const statKind = /P>\s*z\b/i.test(header.replace(/\|/g, " ")) ? "z" : "t";
    const dependent = stataDependent(lines, headerIdx);
    const coefficients = [];
    let i = headerIdx + 1;
    for (; i < lines.length; i += 1) {
      if (i !== headerIdx && isStataHeader(lines[i])) break;
      const parsed = parseStataCoefLine(lines[i]);
      if (parsed.type === "end" && coefficients.length) {
        i += 1;
        break;
      }
      if (parsed.type === "skip") continue;
      if (parsed.type === "omit") {
        result.warnings.push(`变量 ${parsed.name} 在原文中被省略，未写入系数。`);
        continue;
      }
      if (parsed.type === "bad") {
        if (coefficients.length && looksLikeNextBlock(lines[i])) break;
        result.warnings.push(`有一行看起来像系数，但数字无法识别，已跳过：${clip(lines[i])}`);
        result.uncertain = true;
        continue;
      }
      if (parsed.type === "coef") {
        parsed.coef.statKind = statKind;
        coefficients.push(parsed.coef);
      }
    }
    if (!coefficients.length) {
      result.warnings.push("识别到 Stata 系数表头，但没有读到系数行。");
      result.uncertain = true;
      cursor = i;
      return;
    }
    result.models.push({
      header: `(${result.models.length + 1})`,
      dependent,
      seNote: detectStataSe(preamble),
      statKind,
      coefficients,
      stats: extractStataStats(preamble),
    });
    cursor = i;
  });
  return result.models.length ? result : null;
}

function stataDependent(lines, headerIdx) {
  const left = lines[headerIdx].split("|")[0].trim();
  if (left && /[A-Za-z_\u4e00-\u9fff]/.test(left)) return left;
  return null;
}

function parseStataCoefLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return { type: "skip" };
  if (/^[-+|=\s]{4,}$/.test(trimmed)) {
    return /^[-+\s]{4,}$/.test(trimmed) ? { type: "end" } : { type: "skip" };
  }
  if (/omitted|dropped/i.test(trimmed) && trimmed.includes("|")) {
    const name = trimmed.split("|")[0].trim();
    return { type: "omit", name: name || "（未命名）" };
  }
  let name;
  let rest;
  if (trimmed.includes("|")) {
    const idx = trimmed.indexOf("|");
    name = trimmed.slice(0, idx).trim();
    rest = trimmed.slice(idx + 1).trim();
  } else {
    const tokens = trimmed.split(/\s+/);
    if (tokens.length < 5) return { type: "bad" };
    name = tokens[0];
    rest = tokens.slice(1).join(" ");
  }
  if (!name || !/[A-Za-z_\u4e00-\u9fff]/.test(name)) return { type: "bad" };
  const tokens = rest.split(/\s+/).filter(Boolean);
  if (tokens.length < 4) return { type: "bad" };
  const coef = parseNumericToken(tokens[0]);
  const se = parseNumericToken(tokens[1]);
  const stat = parseNumericToken(tokens[2]);
  const p = parseNumericToken(tokens[3]);
  if (coef.invalid || (se.invalid && !se.missing) || stat.invalid || p.invalid) return { type: "bad" };
  return {
    type: "coef",
    coef: {
      ...blankCoef(name),
      coef: coef.value,
      coefText: coef.text,
      stars: coef.stars || "",
      se: se.missing ? null : se.value,
      seText: se.missing ? null : se.text,
      stat: stat.value,
      statText: stat.text,
      p: p.value,
      pText: p.text,
    },
  };
}

function looksLikeNextBlock(line) {
  return /^\s*\.\s+\S/.test(line)
    || /^\s*Dependent Variable\s*:/i.test(line)
    || /Number of obs/i.test(line);
}

function extractStataStats(region) {
  const stats = {};
  const n = region.match(/Number of obs\s*=\s*([0-9][0-9,]*)/i);
  const f = region.match(/\bF\(\s*[\d.]+\s*,\s*[\d.]+\s*\)\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/);
  const adj = region.match(/Adj(?:usted)? R-squared\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/i);
  const r2 = region.match(/(?<!Adj )(?<!Adjusted )R-squared\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/i);
  const pseudo = region.match(/Pseudo R2\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))/i);
  if (n) stats.n = numStat(n[1]);
  if (f) stats.f = numStat(f[1]);
  if (adj) stats.adjR2 = numStat(adj[1]);
  if (r2) stats.r2 = numStat(r2[1]);
  if (pseudo) stats.pseudoR2 = numStat(pseudo[1]);
  return stats;
}

function detectStataSe(region) {
  if (/adjusted for \d+ clusters|clustered|聚类/i.test(region)) return "cluster";
  if (/\bRobust\b|vce\(robust\)|,\s*robust\b/i.test(region)) return "robust";
  return "ordinary";
}

function tryDelimited(text) {
  const delimiter = detectDelimiter(text);
  if (!delimiter) return null;
  const rows = parseDelimitedRows(text, delimiter);
  if (!gridLooksRectangular(rows)) return null;
  const long = tryLong(rows);
  if (long) return long;
  const grid = interpretGrid(rows, { notes: [], source: "csv", sourceLabel: "CSV 或分隔表" });
  if (!grid || !grid.models.some((model) => model.coefficients.some((coef) => coef.coef != null))) return null;
  return grid;
}

function detectDelimiter(text) {
  const sample = text.split("\n").filter((line) => line.trim()).slice(0, 12);
  const score = (delimiter) => sample.filter((line) => line.split(delimiter).length >= 2).length;
  const tab = score("\t");
  const comma = score(",");
  const semi = score(";");
  if (tab >= 2 && tab >= comma && tab >= semi) return "\t";
  if (comma >= 2 && comma >= semi) return ",";
  if (semi >= 2) return ";";
  if (!text.includes(",") && (text.match(/，/g) || []).length >= 2) return "，";
  return null;
}

export function parseDelimitedRows(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const source = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value !== ""));
}

function gridLooksRectangular(rows) {
  if (rows.length < 2) return false;
  const width = median(rows.map((row) => row.length));
  if (width < 2) return false;
  const consistent = rows.filter((row) => row.length === width).length >= rows.length * 0.6;
  const numeric = rows.some((row) => row.some((cell) => /[0-9]/.test(cell)));
  return consistent && numeric;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function canonicalHeader(header) {
  const compact = header.trim().toLowerCase().replace(/\s+/g, "").replace(/\./g, "");
  const table = {
    变量: "variable",
    变量名: "variable",
    variable: "variable",
    var: "variable",
    name: "variable",
    varname: "variable",
    模型: "model",
    model: "model",
    列: "model",
    系数: "coef",
    coef: "coef",
    coefficient: "coef",
    b: "coef",
    estimate: "coef",
    估计值: "coef",
    标准误: "se",
    se: "se",
    std: "se",
    stderr: "se",
    std_err: "se",
    稳健标准误: "se",
    t: "t",
    t值: "t",
    tstat: "t",
    "t-stat": "t",
    t_stat: "t",
    t统计量: "t",
    z: "z",
    z值: "z",
    z统计量: "z",
    p: "p",
    p值: "p",
    pvalue: "p",
    p_value: "p",
    prob: "p",
    星号: "stars",
    stars: "stars",
    star: "stars",
    n: "n",
    样本量: "n",
    观测值: "n",
    r2: "r2",
    "r²": "r2",
    "r-squared": "r2",
    adjr2: "adjR2",
    adjustedr2: "adjR2",
    调整r2: "adjR2",
    "调整r²": "adjR2",
    f: "f",
    f统计量: "f",
    f值: "f",
  };
  return table[compact] || table[header.trim().toLowerCase()] || null;
}

function tryLong(rows) {
  const headers = rows[0].map((header) => canonicalHeader(header));
  const idx = {};
  headers.forEach((header, index) => {
    if (header && idx[header] == null) idx[header] = index;
  });
  if (idx.variable == null || idx.coef == null) return null;
  const result = emptyResult("csv", "CSV 或分隔表");
  const models = new Map();
  const seHeader = idx.se != null ? rows[0][idx.se] : "";
  const seNote = /cluster|聚类/i.test(seHeader) ? "cluster" : (/robust|稳健/i.test(seHeader) ? "robust" : "ordinary");
  const statKind = idx.z != null && idx.t == null ? "z" : "t";
  const ensure = (name) => {
    const key = name && name.trim() ? name.trim() : "(1)";
    if (!models.has(key)) {
      models.set(key, {
        header: key,
        dependent: null,
        seNote,
        statKind,
        coefficients: [],
        stats: {},
      });
    }
    return models.get(key);
  };
  for (const row of rows.slice(1)) {
    const name = (row[idx.variable] || "").trim();
    if (!name) continue;
    const model = ensure(idx.model != null ? row[idx.model] : "(1)");
    const extras = ["se", "t", "z", "p"].some((key) => idx[key] != null && (row[idx[key]] || "").trim());
    const statKey = classifyStat(name);
    if (statKey && !extras) {
      const tok = parseNumericToken(row[idx.coef] || "");
      if (!tok.invalid && tok.value != null) model.stats[statKey] = { value: tok.value, text: tok.text };
      else {
        result.warnings.push(`统计量 ${name} 的数字无法识别，已留空。`);
        result.uncertain = true;
      }
      continue;
    }
    const coef = parseNumericToken(row[idx.coef] || "");
    if (coef.invalid || coef.value == null) {
      result.warnings.push(`变量 ${name} 的系数无法识别，已跳过这一行。`);
      result.uncertain = true;
      continue;
    }
    const se = readOptional(row, idx.se);
    const t = readOptional(row, idx.t);
    const z = readOptional(row, idx.z);
    const p = readOptional(row, idx.p);
    if (se?.invalid || t?.invalid || z?.invalid || p?.invalid) {
      result.warnings.push(`变量 ${name} 有一列数字无法识别，该列留空。`);
      result.uncertain = true;
    }
    const stat = t && !t.invalid && t.value != null ? t : (z && !z.invalid ? z : null);
    const starCell = idx.stars != null ? (row[idx.stars] || "").trim() : "";
    model.coefficients.push({
      ...blankCoef(name),
      coef: coef.value,
      coefText: coef.text,
      stars: starCell || coef.stars || "",
      se: se && !se.invalid ? se.value : null,
      seText: se && !se.invalid ? se.text : null,
      stat: stat ? stat.value : null,
      statText: stat ? stat.text : null,
      statKind: z && !t ? "z" : (stat ? statKind : null),
      p: p && !p.invalid ? p.value : null,
      pText: p && !p.invalid ? p.text : null,
    });
    if (idx.n != null && row[idx.n]) {
      const n = numStat(row[idx.n]);
      if (n) model.stats.n = n;
    }
    if (idx.r2 != null && row[idx.r2]) {
      const r2 = numStat(row[idx.r2]);
      if (r2) model.stats.r2 = r2;
    }
    if (idx.adjR2 != null && row[idx.adjR2]) {
      const adj = numStat(row[idx.adjR2]);
      if (adj) model.stats.adjR2 = adj;
    }
    if (idx.f != null && row[idx.f]) {
      const f = numStat(row[idx.f]);
      if (f) model.stats.f = f;
    }
  }
  result.models = [...models.values()].filter((model) => model.coefficients.length);
  if (!result.models.length) return null;
  result.models.forEach((model, index) => {
    if (!model.header || model.header === "(1)" && result.models.length > 1 && index > 0) {
      model.header = `(${index + 1})`;
    }
  });
  if (result.models.length > 1) {
    result.models.forEach((model, index) => {
      if (/^\(\d+\)$/.test(model.header) && model.header === "(1)" && index > 0) model.header = `(${index + 1})`;
    });
  }
  return result;
}

function readOptional(row, index) {
  if (index == null) return null;
  const raw = (row[index] || "").trim();
  if (!raw) return null;
  return parseNumericToken(raw);
}

function tryPublication(text) {
  const notes = [];
  const body = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (isFooter(line)) {
      notes.push(line.trim());
      continue;
    }
    if (/^[-+|=\s]{4,}$/.test(line.trim())) continue;
    body.push(line);
  }
  if (body.length < 2) return null;
  const header = body.find((line) => {
    const tokens = line.trim().split(/\s+/).filter(Boolean);
    return tokens.length >= 1 && tokens.every(isModelLabel);
  });
  const anchors = header ? modelAnchors(header) : null;
  const rows = body.map((line) => (anchors ? assignColumns(line, anchors) : splitWide(line)));
  return interpretGrid(rows, {
    notes,
    source: "grid",
    sourceLabel: "已排版的回归表",
  });
}

function modelAnchors(line) {
  const anchors = [];
  const re = /\(\d+\)|模型\s*\d+|m\d+/gi;
  let match = re.exec(line);
  while (match) {
    anchors.push({ start: match.index, end: match.index + match[0].length });
    match = re.exec(line);
  }
  return anchors.length ? anchors : null;
}

// esttab right-aligns numbers under the model labels, and leaves a blank
// cell when a variable is absent. Split on spaces alone would slide that
// number into the wrong column.
function assignColumns(line, anchors) {
  const tokens = [...line.matchAll(/\S+/g)].map((match) => ({
    text: match[0],
    end: match.index + match[0].length,
  }));
  const cells = anchors.map(() => "");
  const labels = [];
  for (const token of tokens) {
    if (token.end <= anchors[0].start - 2) {
      labels.push(token.text);
      continue;
    }
    let best = 0;
    let bestDist = Infinity;
    anchors.forEach((anchor, index) => {
      const dist = Math.abs(token.end - anchor.end);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    cells[best] = cells[best] ? `${cells[best]} ${token.text}` : token.text;
  }
  return [labels.join(" "), ...cells];
}

function isFooter(line) {
  const s = line.trim();
  if (!s) return false;
  return /parentheses|in brackets/i.test(s)
    || (/p\s*</i.test(s) && /\*/.test(s))
    || /括号/.test(s)
    || (/显著/.test(s) && /\*/.test(s));
}

function splitWide(line) {
  if (line.includes("\t")) return line.split("\t").map((cell) => cell.trim());
  if (/\s{2,}/.test(line)) {
    const lead = (line.match(/^\s*/) || [""])[0].length;
    const bits = line.trim().split(/\s{2,}/).map((cell) => cell.trim()).filter((cell) => cell !== "");
    if (lead >= 2 && bits.length && bits.every(isParenNumber)) return ["", ...bits];
    return bits;
  }
  return line.trim().split(/\s+/);
}

function isModelLabel(token) {
  return /^[（(]\d+[)）]$/.test(token) || /^模型\s*\d+$/.test(token) || /^m\d+$/i.test(token);
}

function isParenNumber(token) {
  return /^[（(\[]\s*[+-]?(?:\d|\.)/.test(token) && !isModelLabel(token);
}

function isNumericishCell(cell) {
  if (!cell) return false;
  const tok = parseNumericToken(String(cell).replace(/\s+(\*+|†|\+)$/, "$1"));
  return !tok.invalid && !tok.missing && tok.value != null;
}

function isBareNumber(cell) {
  if (!cell) return false;
  const tok = parseNumericToken(cell);
  return !tok.invalid && !tok.stars && tok.value != null;
}

export function classifyStat(label) {
  const compact = String(label ?? "").trim().toLowerCase().replace(/\s+/g, "").replace(/[．。.]/g, "");
  if (/^(n|obs|observations|观测值|样本量|样本数|观察值|nobs)$/.test(compact)) return "n";
  if (/^(r2|r²|r\^2|r-sq|rsq|rsquared|r-squared|拟合优度)$/.test(compact)) return "r2";
  if ((/adj/.test(compact) || /调整/.test(label)) && /r/i.test(label)) return "adjR2";
  if (/pseudor2|pr2|pseudor²/.test(compact)) return "pseudoR2";
  if (/^(f|f统计量|f值|f-stat|fstatistic|f统计值)$/.test(compact)) return "f";
  return null;
}

function interpretGrid(rows, meta) {
  if (!rows.length) return null;
  const result = emptyResult(meta.source, meta.sourceLabel);
  const noteText = (meta.notes || []).join("\n");
  result.starLegend = parseStarLegend(noteText);
  const seNote = seNoteFromNotes(noteText);
  const hasParens = rows.some((row) => row.some((cell) => isParenNumber(cell)));
  const hasStars = rows.some((row) => row.some((cell) => /\*/.test(cell) && isNumericishCell(cell)));
  const hasStatLabel = rows.some((row) => classifyStat(row[0] || ""));

  let start = 0;
  let modelNames = [];
  const first = rows[0];
  const labels = first.filter(Boolean);
  if (labels.length && labels.every(isModelLabel)) {
    modelNames = labels;
    start = 1;
  } else if (first.length >= 2 && (first[0] === "" || canonicalHeader(first[0]) === "variable" || /变量/.test(first[0])) && first.slice(1).every((cell) => cell && !isNumericishCell(cell))) {
    modelNames = first.slice(1);
    start = 1;
  }

  if (!modelNames.length && !hasStars && !hasParens && !hasStatLabel) return null;

  result.parenKind = hasParens ? parenKindFromNotes(noteText) : null;
  if (hasParens && result.parenKind === "unknown") {
    result.uncertain = true;
    result.warnings.push("未能从原文判断括号里是标准误还是 t 统计量。切换括号内容只改变表注写法，不会把一种统计量换算成另一种。");
  }

  let modelCount = modelNames.length;
  if (!modelCount) {
    for (const row of rows.slice(start)) {
      const numeric = row.filter((cell) => isNumericishCell(cell) || isParenNumber(cell)).length;
      modelCount = Math.max(modelCount, numeric);
    }
  }
  if (!modelCount) return null;

  const variables = [];
  const statRows = [];
  let dependents = null;
  for (let i = start; i < rows.length; i += 1) {
    const norm = normalizeRow(rows[i], modelCount);
    if (!norm) {
      result.warnings.push(`未能识别这一行，已跳过：${clip(rows[i].join(" "))}`);
      result.uncertain = true;
      continue;
    }
    if (!norm.label && variables.length === 0 && statRows.length === 0 && norm.cells.every((cell) => !cell || (!isNumericishCell(cell) && !isParenNumber(cell)))) {
      if (norm.cells.some(Boolean)) {
        dependents = norm.cells;
        continue;
      }
    }
    if (norm.textRow && !norm.label && variables.length === 0 && statRows.length === 0) {
      dependents = norm.cells;
      continue;
    }
    const next = i + 1 < rows.length ? normalizeRow(rows[i + 1], modelCount) : null;
    const nextIsParen = Boolean(next && !next.label && next.cells.some(Boolean) && next.cells.every((cell) => !cell || isParenNumber(cell)));
    const statKey = classifyStat(norm.label);
    if (statKey && !nextIsParen && norm.cells.every((cell) => !cell || isBareNumber(cell))) {
      statRows.push({ key: statKey, cells: norm.cells });
      continue;
    }
    if (!norm.label && norm.cells.every((cell) => !cell || isParenNumber(cell))) {
      if (variables.length && !variables[variables.length - 1].parens) {
        variables[variables.length - 1].parens = norm.cells;
      } else {
        result.warnings.push("有一行括号没有对应的变量，已忽略。");
        result.uncertain = true;
      }
      continue;
    }
    if (norm.label && norm.cells.every((cell) => !isNumericishCell(cell))) {
      result.extraRows.push({ label: norm.label, values: norm.cells.map((cell) => cell || "") });
      continue;
    }
    if (norm.label && norm.cells.some((cell) => isNumericishCell(cell) || cell === "")) {
      const item = { name: norm.label, cells: norm.cells, parens: null };
      if (nextIsParen) {
        item.parens = next.cells;
        i += 1;
      }
      variables.push(item);
      continue;
    }
    result.warnings.push(`未能识别这一行，已跳过：${clip(rows[i].join(" "))}`);
    result.uncertain = true;
  }

  if (!variables.length) return null;
  const statKind = result.parenKind === "z" ? "z" : (result.parenKind === "t" ? "t" : null);
  for (let i = 0; i < modelCount; i += 1) {
    result.models.push({
      header: modelNames[i] || `(${i + 1})`,
      dependent: dependents && dependents[i] ? dependents[i] : null,
      seNote,
      statKind,
      coefficients: [],
      stats: {},
    });
  }
  for (const variable of variables) {
    variable.cells.forEach((cell, index) => {
      const model = result.models[index];
      if (!model) return;
      const parenCell = variable.parens ? (variable.parens[index] || "") : "";
      if (!String(cell || "").trim() && !parenCell) return;
      const coefTok = String(cell || "").trim()
        ? parseNumericToken(String(cell).replace(/\s+(\*+|†|\+)$/, "$1"))
        : { value: null, text: "", stars: "", invalid: false };
      if (String(cell || "").trim() && (coefTok.invalid || coefTok.value == null)) {
        result.warnings.push(`变量 ${variable.name} 在第 ${index + 1} 列的系数无法识别（${cell}），该格留空。`);
        result.uncertain = true;
      }
      let se = null;
      let stat = null;
      let parenText = null;
      if (parenCell) {
        const parenTok = parseNumericToken(parenCell);
        if (parenTok.invalid || parenTok.value == null) {
          result.warnings.push(`变量 ${variable.name} 在第 ${index + 1} 列的括号数字无法识别（${parenCell}），该格留空。`);
          result.uncertain = true;
        } else if (result.parenKind === "se") se = parenTok;
        else if (result.parenKind === "t" || result.parenKind === "z") stat = parenTok;
        else parenText = parenTok.text;
      }
      model.coefficients.push({
        ...blankCoef(variable.name),
        coef: coefTok.invalid ? null : coefTok.value,
        coefText: coefTok.invalid ? "" : (coefTok.text || ""),
        stars: coefTok.invalid ? "" : (coefTok.stars || ""),
        se: se ? se.value : null,
        seText: se ? se.text : null,
        stat: stat ? stat.value : null,
        statText: stat ? stat.text : null,
        statKind: stat ? statKind : null,
        parenText,
      });
    });
  }
  for (const stat of statRows) {
    stat.cells.forEach((cell, index) => {
      if (!cell || !result.models[index]) return;
      const tok = parseNumericToken(cell);
      if (tok.invalid || tok.value == null) {
        result.warnings.push(`统计量有一格无法识别（${cell}），已留空。`);
        result.uncertain = true;
        return;
      }
      result.models[index].stats[stat.key] = { value: tok.value, text: tok.text };
    });
  }
  if (!result.models.some((model) => model.coefficients.some((coef) => coef.coef != null || coef.coefText))) return null;
  return result;
}

function normalizeRow(parts, modelCount) {
  const cleaned = parts.map((cell) => String(cell ?? "").trim());
  while (cleaned.length && cleaned[cleaned.length - 1] === "") cleaned.pop();
  if (!cleaned.length) return null;
  if (cleaned.length === modelCount && cleaned.every((cell) => cell && !isNumericishCell(cell) && !isParenNumber(cell))) {
    return { label: "", cells: cleaned, textRow: true };
  }
  if (cleaned.length === modelCount && cleaned.every((cell) => !cell || isParenNumber(cell))) {
    return { label: "", cells: pad(cleaned, modelCount) };
  }
  if (cleaned[0] === "" && cleaned.length === modelCount + 1) {
    return { label: "", cells: cleaned.slice(1) };
  }
  if (cleaned.length === modelCount + 1) {
    return { label: cleaned[0], cells: cleaned.slice(1) };
  }
  if (cleaned.length < modelCount + 1 && cleaned[0] && !isParenNumber(cleaned[0]) && !isModelLabel(cleaned[0])) {
    return { label: cleaned[0], cells: pad(cleaned.slice(1), modelCount), ragged: true };
  }
  if (cleaned.length > modelCount + 1 && cleaned[0] && !isParenNumber(cleaned[0])) {
    return { label: cleaned[0], cells: cleaned.slice(1, modelCount + 1), ragged: true };
  }
  return null;
}

function pad(cells, count) {
  const next = cells.slice(0, count);
  while (next.length < count) next.push("");
  return next;
}

function parenKindFromNotes(text) {
  if (!text.trim()) return "unknown";
  if (/z\s*stat/i.test(text) || /括号内为\s*z/i.test(text)) return "z";
  if (/t\s*stat/i.test(text) || /括号内为\s*t/i.test(text)) return "t";
  if (/standard error/i.test(text) || /括号内为/.test(text) && /标准误/.test(text)) return "se";
  return "unknown";
}

function seNoteFromNotes(text) {
  if (/cluster|聚类/i.test(text)) return "cluster";
  if (/robust|稳健/i.test(text)) return "robust";
  return "ordinary";
}

export function parseStarLegend(text) {
  const levels = [];
  const re = /(\*+)\s*p\s*<\s*([0-9]*\.?[0-9]+)/gi;
  let match = re.exec(text);
  while (match) {
    levels.push({ star: match[1], p: Number(match[2]), text: match[2] });
    match = re.exec(text);
  }
  return levels.length ? levels : null;
}

function clip(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
}
