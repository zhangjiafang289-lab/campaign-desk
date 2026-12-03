export const dayMs = 86_400_000;
export const isoDate = date => date.toISOString().slice(0, 10);
export const addDays = (iso, count) => isoDate(new Date(Date.parse(`${iso}T00:00:00Z`) + count * dayMs));
export const daysBetween = (start, end) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / dayMs) + 1;
export const minDate = (first, second) => (first < second ? first : second);
export const defaultRules = Object.freeze({ zeroConversionSpend: 25, productSpend: 50, productRoas: 3, creativeIncrease: 30 });

export function readDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+date) && isoDate(date) === value ? date : null;
}

export function reportWindow(anchor, days, range) {
  if (!range || (!range.start && !range.end)) {
    const base = typeof anchor === "string" ? readDate(anchor) : anchor;
    return { end: base, days, start: base && isoDate(new Date(+base - (days - 1) * dayMs)) };
  }
  const start = readDate(range.start);
  const end = readDate(range.end);
  if (!start || !end || start > end) throw new Error("请选择有效的开始和结束日期，结束日期不得早于开始日期。");
  const span = Math.round((+end - +start) / dayMs) + 1;
  if (span > 366) throw new Error("每次最多比较 366 天。请缩短日期范围。");
  return { start: range.start, end, days: span };
}

export function normalizeRules(fields) {
  const result = Object.fromEntries(Object.keys(defaultRules).map(key => [key, Number(fields[key])]));
  if (Object.values(result).some(value => !Number.isFinite(value) || value <= 0)) throw new Error("请为每条规则填写大于零的数值。");
  return result;
}

export function parseCsv(source) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const input = String(source ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (char === '"' && quoted && input[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (char === '"' && (quoted || !field)) {
      quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\n")) {
      row.push(field.trim());
      field = "";
      if (char === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error("CSV 中存在未闭合的引号。");
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export const importHeaders = ["date", "channel", "account", "dimension", "name", "spend", "value", "conversions"];
const optionalHeaders = ["http_status", "stock", "setting_issue", "campaign", "clicks", "impressions"];
const allowedDimensions = new Set(["account", "terms", "products", "creatives"]);

export function normalizeImport(source, channels) {
  const [headers, ...rows] = parseCsv(source);
  if (!headers || !rows.length || importHeaders.some(header => !headers.includes(header))) {
    throw new Error("CSV 需要模板中的八列与至少一行数据。");
  }
  if (new Set(headers).size !== headers.length) throw new Error("CSV 有重复的列名。");
  const records = new Map();
  rows.forEach((row, index) => {
    const line = `第 ${index + 2} 行`;
    if (row.length !== headers.length) throw new Error(`${line}的列数与表头不一致。`);
    const fields = Object.fromEntries(headers.map((name, column) => [name, row[column]]));
    const { date, channel, account, dimension, name } = fields;
    if (!readDate(date)) throw new Error(`${line}的日期须为有效的 YYYY-MM-DD。`);
    if (!Object.hasOwn(channels, channel) || !account || !allowedDimensions.has(dimension) || (dimension !== "account" && !name)) {
      throw new Error(`${line}的渠道、账户、维度或名称无效。`);
    }
    const number = key => {
      const raw = fields[key];
      if (raw === "" && key !== "spend") return null;
      if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) throw new Error(`${line}的 ${key} 须为非负数。`);
      return Number(raw);
    };
    const id = JSON.stringify([date, channel, account, dimension, dimension === "account" ? "" : name]);
    if (records.has(id)) throw new Error(`${line}与前面的日期、渠道、账户和条目重复。`);
    records.set(id, {
      id, date, channel, account, dimension, name,
      spend: number("spend"), value: number("value"), conversions: number("conversions"),
      ...Object.fromEntries(optionalHeaders.map(key => [key, fields[key] || ""])),
    });
  });
  return [...records.values()];
}

export function sums(rows) {
  if (!rows.length) return { spend: null, value: null, conversions: null, roas: null, cpa: null };
  const total = Object.fromEntries(["spend", "value", "conversions"].map(key => [
    key,
    rows.every(row => row[key] !== null && row[key] !== undefined) ? rows.reduce((sum, row) => sum + Number(row[key]), 0) : null,
  ]));
  const roas = total.spend && total.value !== null ? total.value / total.spend : null;
  const cpa = total.spend !== null && total.conversions ? total.spend / total.conversions : null;
  return { ...total, roas, cpa };
}

export const strategyFields = Object.freeze({ targetCpa: "目标 CPA (USD)", targetRoas: "目标 ROAS (倍)", margin: "毛利率 (%)" });

export function normalizeStrategy(fields) {
  const result = Object.fromEntries(Object.keys(strategyFields).map(key => {
    const raw = String(fields[key] ?? "").trim();
    return [key, raw === "" || raw === "null" ? null : Number(raw)];
  }));
  if (Object.values(result).some(value => value !== null && (!Number.isFinite(value) || value <= 0))) {
    throw new Error("目标须为大于零的数值，不设置可留空。");
  }
  if (result.margin !== null && result.margin > 100) throw new Error("毛利率不能超过 100%。");
  return result;
}

export const breakEvenRoas = margin => (margin ? 100 / margin : null);

export function opportunities(page, rows, previous = [], rules = defaultRules, strategyOf = () => ({})) {
  const priorRows = new Map(previous.map(row => [row.id, row]));
  return rows.flatMap(row => {
    const strategy = strategyOf(row.account ?? row.account_id) ?? {};
    const zeroLimit = strategy.targetCpa ?? rules.zeroConversionSpend;
    const roasLimit = strategy.targetRoas ?? rules.productRoas;
    const breakEven = breakEvenRoas(strategy.margin);
    const roas = row.value !== null && row.value !== undefined && row.spend > 0 ? row.value / row.spend : null;
    const miss = row.spend >= zeroLimit && row.conversions === 0;
    const url = row.http_status === "404" || row.http_status === "410";
    const stock = row.stock === "0";
    const issue = row.setting_issue || row.issue || "";
    const before = priorRows.get(row.id);
    const fatigue = page === "creatives" && row.complete && before?.complete && before.spend > 0 && before.conversions > 0 && row.conversions > 0 && row.spend / row.conversions >= (1 + rules.creativeIncrease / 100) * (before.spend / before.conversions);
    const good = page === "products" && row.spend >= rules.productSpend && roas !== null && roas >= roasLimit;
    const loss = breakEven !== null && row.conversions > 0 && roas !== null && row.spend >= rules.zeroConversionSpend && roas < breakEven;
    const reasons = [
      url && `落地页状态 ${row.http_status}`,
      stock && "报表库存为零",
      issue && `配置异常 · ${issue}`,
      miss && `花费至少 $${zeroLimit}${strategy.targetCpa ? "（账户目标 CPA）" : ""} 且转化为零`,
      loss && `ROAS ${roas.toFixed(2)} 倍低于盈亏平衡 ${breakEven.toFixed(2)} 倍`,
      fatigue && `转化成本较前期上升至少 ${rules.creativeIncrease}%`,
      good && `花费至少 $${rules.productSpend} 且 ROAS 达到 ${roasLimit} 倍${strategy.targetRoas ? "（账户目标 ROAS）" : ""}`,
    ].filter(Boolean);
    const reason = reasons.join("；");
    if (!reason) return [];
    const high = url || stock || Boolean(issue) || miss || loss;
    return [{ ...row, page, reason, priority: high ? "high" : "mid", label: high ? "优先复核" : "建议关注" }];
  });
}

export const tokenize = text => String(text ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function ngrams(rows, { minN = 1, maxN = 3, targetCpa = defaultRules.zeroConversionSpend, conversionLagDays = 0, anchor = null } = {}) {
  const lagCutoff = conversionLagDays > 0 && anchor ? addDays(anchor, -conversionLagDays) : null;
  const eligible = lagCutoff ? rows.filter(row => {
    const d = row.date || row.row_date || "";
    return !d || d <= lagCutoff;
  }) : rows;
  const groups = new Map();
  for (const row of eligible) {
    const words = tokenize(row.name);
    const seen = new Set();
    for (let n = minN; n <= maxN; n += 1) {
      for (let index = 0; index + n <= words.length; index += 1) {
        const gram = words.slice(index, index + n).join(" ");
        if (seen.has(gram)) continue;
        seen.add(gram);
        const group = groups.get(gram) ?? { gram, n, rows: [] };
        group.rows.push(row);
        groups.set(gram, group);
      }
    }
  }
  return [...groups.values()].map(({ gram, n, rows: members }) => {
    const total = sums(members);
    const cpa = total.cpa;
    const waste = total.conversions === 0 && total.spend !== null && total.spend >= targetCpa;
    const costly = !waste && cpa !== null && cpa >= targetCpa * 2;
    const reason = waste ? `花费 ≥ 目标 CPA $${targetCpa} 且零转化` : costly ? `CPA $${cpa.toFixed(2)} 达到目标的 ${(cpa / targetCpa).toFixed(1)} 倍` : "";
    const firstAcc = members[0].account ?? members[0].account_id;
    return {
      id: `ngram:${gram}`, name: gram, gram, n, terms: members.length,
      account: firstAcc, account_id: firstAcc,
      accounts: new Set(members.map(row => row.account ?? row.account_id)).size,
      ...total, waste, costly, reason,
    };
  }).sort((first, second) => Number(second.waste) - Number(first.waste) || Number(second.costly) - Number(first.costly) || (second.spend ?? 0) - (first.spend ?? 0));
}

export function freshness(dates, start, end) {
  const known = new Set(dates);
  const last = dates.reduce((max, date) => (date > max ? date : max), "");
  if (!last) return { last: null, lag: null, missing: [], status: "empty", label: "无账户日报" };
  const missing = start && end && start <= end
    ? Array.from({ length: daysBetween(start, end) }, (_, index) => addDays(start, index)).filter(date => !known.has(date))
    : [];
  const lag = end ? Math.max(0, daysBetween(last, end) - 1) : 0;
  const status = lag ? "stale" : missing.length ? "gaps" : "fresh";
  const label = lag ? `滞后 ${lag} 天` : missing.length ? `缺 ${missing.length} 天` : "完整";
  return { last, lag, missing, status, label };
}

export const alertMetrics = Object.freeze({ spend: "花费", value: "归因转化价值", conversions: "转化", roas: "ROAS", cpa: "CPA" });
export const alertComparators = Object.freeze({ gt: "高于", lt: "低于" });

export function metricValue(totals, metric) {
  if (!totals) return null;
  if (metric === "cpa") return totals.spend !== null && totals.conversions ? totals.spend / totals.conversions : null;
  if (metric === "roas") return totals.spend && totals.value !== null ? totals.value / totals.spend : null;
  return totals[metric] ?? null;
}

export function normalizeAlert(fields) {
  const threshold = Number(fields.threshold);
  const days = Number(fields.days);
  if (!Object.hasOwn(alertMetrics, fields.metric) || !Object.hasOwn(alertComparators, fields.comparator)) throw new Error("请选择告警指标和比较方式。");
  if (!Number.isFinite(threshold) || threshold < 0) throw new Error("告警阈值须为非负数。");
  if (![1, 7, 14, 30].includes(days)) throw new Error("请选择告警窗口。");
  if (!fields.account) throw new Error("请选择告警账户。");
  return { account: fields.account, metric: fields.metric, comparator: fields.comparator, threshold, days };
}

export function evaluateAlert(rule, totals, complete) {
  const value = metricValue(totals, rule.metric);
  if (!complete || value === null) return { state: "unknown", value };
  const hit = rule.comparator === "gt" ? value > rule.threshold : value < rule.threshold;
  return { state: hit ? "triggered" : "ok", value };
}

export function normalizeBudget(fields) {
  const amount = Number(fields.amount);
  if (!fields.account) throw new Error("请选择预算账户。");
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("预算金额须大于零。");
  const { start } = reportWindow(null, 1, { start: fields.start, end: fields.end });
  return { account: fields.account, amount, start, end: fields.end };
}

export function budgetPacing(plan, daily, dataEnd) {
  const start = plan.start ?? plan.start_date;
  const end = plan.end ?? plan.end_date;
  const totalDays = daysBetween(start, end);
  const elapsed = !dataEnd || dataEnd < start ? 0 : daysBetween(start, minDate(end, dataEnd));
  const observed = daily.filter(row => row.spend !== null && row.spend !== undefined);
  const spent = Math.round(observed.reduce((sum, row) => sum + Number(row.spend), 0) * 100) / 100;
  const complete = elapsed > 0 && daily.length === elapsed && daily.every(row => row.complete);
  const expected = Math.round((plan.amount * elapsed / totalDays) * 100) / 100;
  const pace = elapsed && expected ? spent / expected : null;
  const projected = complete ? Math.round((spent / elapsed * totalDays) * 100) / 100 : null;
  const remainingDays = totalDays - elapsed;
  const remainingDaily = remainingDays > 0 ? Math.round((Math.max(0, plan.amount - spent) / remainingDays) * 100) / 100 : null;
  let status = "on-track";
  if (!elapsed) status = "not-started";
  else if (!complete) status = "partial";
  else if (pace > 1.1) status = "over";
  else if (pace < 0.9) status = "under";
  const labels = { "not-started": "未开始", partial: "覆盖不足", over: "超支", under: "欠支", "on-track": "正常" };
  return { totalDays, elapsed, spent, expected, pace, projected, remainingDaily, complete, status, label: labels[status] };
}

export const changeKinds = Object.freeze(["预算", "出价", "否定关键词", "素材", "商品", "定向", "开关修复", "其他"]);

export function normalizeChange(fields) {
  const description = String(fields.description ?? "").trim();
  const window = Number(fields.window ?? fields.window_days);
  const date = fields.date ?? fields.effective_date;
  if (!fields.account) throw new Error("请选择变更账户。");
  reportWindow(null, 1, { start: date, end: date });
  if (!changeKinds.includes(fields.kind)) throw new Error("请选择变更类型。");
  if (!description) throw new Error("请填写变更内容。");
  if (![3, 7, 14].includes(window)) throw new Error("请选择观测窗口（3 / 7 / 14 天）。");
  return { account: fields.account, date, kind: fields.kind, description, window };
}

export function observeChange(before, after, window, dataEnd) {
  const covered = rows => rows.filter(row => row.complete).length;
  const beforeTotals = sums(before.filter(row => row.spend !== null && row.spend !== undefined));
  const afterTotals = sums(after.filter(row => row.spend !== null && row.spend !== undefined));
  const afterEnd = after.at(-1)?.date;
  const ready = covered(before) === window && covered(after) === window && beforeTotals.spend !== null && afterTotals.spend !== null;
  const status = ready ? "ready" : dataEnd && afterEnd && afterEnd > dataEnd ? "observing" : "insufficient";
  const delta = metric => {
    const first = metricValue(beforeTotals, metric);
    const second = metricValue(afterTotals, metric);
    return ready && first && second !== null ? second / first - 1 : null;
  };
  const labels = { ready: "可评估", observing: "观测中", insufficient: "覆盖不足" };
  return { before: beforeTotals, after: afterTotals, beforeDays: covered(before), afterDays: covered(after), status, label: labels[status], delta };
}

export function naturalPeriod(kind, anchor) {
  if (!readDate(anchor)) throw new Error("请选择有效的基准日。");
  if (kind === "day") return { kind, start: anchor, end: anchor, prevStart: addDays(anchor, -1), prevEnd: addDays(anchor, -1) };
  if (kind === "week") {
    const weekday = (new Date(`${anchor}T00:00:00Z`).getUTCDay() + 6) % 7;
    const end = weekday === 6 ? anchor : addDays(anchor, -weekday - 1);
    const start = addDays(end, -6);
    return { kind, start, end, prevStart: addDays(start, -7), prevEnd: addDays(start, -1) };
  }
  if (kind === "month") {
    const date = new Date(`${anchor}T00:00:00Z`);
    const lastDay = isoDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)));
    const end = lastDay === anchor ? anchor : isoDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 0)));
    const start = `${end.slice(0, 8)}01`;
    const prevEnd = addDays(start, -1);
    return { kind, start, end, prevStart: `${prevEnd.slice(0, 8)}01`, prevEnd };
  }
  throw new Error("简报类型无效。");
}

export const bulkFormats = Object.freeze({ google: "Google Ads Editor CSV", amazon: "Amazon Bulksheets（Sponsored Products）" });

export function bulkRows(format, items, campaign) {
  const target = String(campaign ?? "").trim();
  if (!target) throw new Error("请填写目标广告系列名称或 ID。");
  if (!items.length) throw new Error("当前范围没有已批准的否词草稿。");
  if (format === "google") {
    return [["Campaign", "Keyword", "Criterion Type"], ...items.map(item => [target, item.keyword, `Campaign negative ${item.match}`])];
  }
  if (format === "amazon") {
    return [
      ["Product", "Entity", "Operation", "Campaign ID", "Ad Group ID", "Keyword Text", "Match Type", "State"],
      ...items.map(item => ["Sponsored Products", "Campaign Negative Keyword", "Create", target, "", item.keyword, item.match === "exact" ? "negativeExact" : "negativePhrase", "enabled"]),
    ];
  }
  throw new Error("请选择导出格式。");
}
