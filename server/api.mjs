import { q } from "./db.mjs";
import { WORKSPACE, ANCHOR } from "./seed.mjs";
import {
  auditHiddenDefaults, summarizeHealth, scanCandidates, preflight, goalCheck,
  platformMeta, defaultRules, defaultTargets, defaultGuardrails,
} from "./rules.mjs";
import {
  addDays, breakEvenRoas, budgetPacing, bulkRows, daysBetween, evaluateAlert,
  freshness as calcFreshness, isoDate, minDate, naturalPeriod, ngrams,
  normalizeAlert, normalizeBudget, normalizeChange, normalizeImport,
  normalizeRules, normalizeStrategy, observeChange, reportWindow, sums,
} from "../public/logic.js";

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
};
const uid = prefix => prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
const nowISO = () => new Date().toISOString();
const readBody = async req => {
  let raw = "";
  req.setEncoding("utf8");
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new Error("请求体不是有效 JSON。"); }
};
const setting = key => {
  const row = q.one("SELECT value FROM setting WHERE workspace_id = ? AND key = ?", WORKSPACE, key);
  return row ? JSON.parse(row.value) : null;
};
const saveSetting = (key, value) => q.run(
  "INSERT INTO setting VALUES (?,?,?) ON CONFLICT(workspace_id,key) DO UPDATE SET value = excluded.value", WORKSPACE, key, JSON.stringify(value),
);
const audit = (actor, action, objectType, objectId, detail) => q.run(
  "INSERT INTO audit VALUES (?,?,?,?,?,?,?)", uid("aud"), nowISO(), actor, action, objectType, objectId, detail,
);

const rules = () => ({ ...defaultRules, ...(setting("rules") ?? {}) });
const targets = () => ({ ...defaultTargets, ...(setting("targets") ?? {}) });
const guardrails = () => ({ ...defaultGuardrails, ...(setting("guardrails") ?? {}) });
const accounts = () => q.all("SELECT * FROM ad_account ORDER BY platform, name");
const connections = () => q.all("SELECT * FROM connection ORDER BY platform");
const members = () => q.all("SELECT * FROM member ORDER BY role");
const dataAnchor = () => q.one("SELECT MAX(date) d FROM metric")?.d ?? ANCHOR;

function strategiesList() {
  const names = new Map(accounts().map(a => [a.id, a.name]));
  return q.all("SELECT * FROM account_strategy ORDER BY account_id").map(row => ({
    ...row,
    account_name: names.get(row.account_id) ?? row.account_id,
    break_even_roas: row.margin ? Math.round(breakEvenRoas(row.margin) * 100) / 100 : null,
  }));
}

function strategiesMap() {
  return new Map(q.all("SELECT * FROM account_strategy").map(row => [row.account_id, row]));
}

function resolveAccountIds(platform = "all", accountId = "all") {
  const all = accounts();
  const scoped = platform === "all" ? all : all.filter(a => a.platform === platform);
  if (accountId === "all") return scoped.map(a => a.id);
  return scoped.filter(a => a.id === accountId).map(a => a.id);
}

// 统一按 [start, end] 与账户集合读取逐日聚合，严格保留缺失日与 NULL 指标。
function windowDaily(accountIds, start, end) {
  if (!accountIds.length || !start || !end || start > end) return [];
  const placeholders = accountIds.map(() => "?").join(",");
  const rows = q.all(
    `SELECT account_id, date, impressions, clicks, spend, conversions, value FROM metric WHERE account_id IN (${placeholders}) AND date BETWEEN ? AND ? ORDER BY date`,
    ...accountIds, start, end,
  );
  const byDate = Map.groupBy(rows, r => r.date);
  const span = daysBetween(start, end);
  return Array.from({ length: span }, (_, index) => {
    const date = addDays(start, index);
    const entries = byDate.get(date) ?? [];
    const agg = sums(entries);
    return {
      date,
      impressions: entries.length ? entries.reduce((s, r) => s + (r.impressions ?? 0), 0) : null,
      clicks: entries.length ? entries.reduce((s, r) => s + (r.clicks ?? 0), 0) : null,
      ...agg,
      coverage: entries.length,
      expected: accountIds.length,
      complete: entries.length === accountIds.length && agg.spend !== null,
    };
  });
}

function freshnessList(rangeStart, rangeEnd) {
  const end = rangeEnd || dataAnchor();
  const start = rangeStart || addDays(end, -13);
  return accounts().map(account => {
    const dates = q.all("SELECT date FROM metric WHERE account_id = ? ORDER BY date", account.id).map(r => r.date);
    const conn = q.one("SELECT status, last_sync_at FROM connection WHERE platform = ?", account.platform);
    const info = calcFreshness(dates, start, end);
    return {
      account_id: account.id,
      external_id: account.external_id,
      platform: account.platform,
      name: account.name,
      timezone: account.timezone,
      last_date: info.last,
      days: dates.length,
      lag_days: info.lag,
      missing_dates: info.missing,
      label: info.label,
      connection: conn?.status ?? "unlinked",
      last_sync_at: conn?.last_sync_at ?? null,
      state: info.status === "fresh" ? "ready" : info.status === "empty" ? "empty" : "partial",
    };
  });
}

function evaluatedAlerts() {
  const end = dataAnchor();
  const names = new Map(accounts().map(a => [a.id, a.name]));
  return q.all("SELECT * FROM alert_rule WHERE workspace_id = ? ORDER BY created_at DESC", WORKSPACE).map(rule => {
    const ids = resolveAccountIds("all", rule.account_id);
    const start = addDays(end, -(rule.days - 1));
    const daily = windowDaily(ids, start, end);
    const complete = ids.length > 0 && daily.length === rule.days && daily.every(d => d.complete);
    const totals = sums(daily.filter(d => d.coverage > 0));
    const evaluated = evaluateAlert(rule, totals, complete);
    return {
      ...rule,
      account_name: rule.account_id === "all" ? "全部已连账户" : (names.get(rule.account_id) ?? rule.account_id),
      window_start: start,
      window_end: end,
      current_value: evaluated.value !== null ? Math.round(evaluated.value * 100) / 100 : null,
      state: evaluated.state,
    };
  });
}

function evaluatedBudgets() {
  const end = dataAnchor();
  const names = new Map(accounts().map(a => [a.id, a.name]));
  return q.all("SELECT * FROM budget_plan WHERE workspace_id = ? ORDER BY start_date DESC, created_at DESC", WORKSPACE).map(plan => {
    const ids = resolveAccountIds("all", plan.account_id);
    const capEnd = minDate(plan.end_date, end);
    const daily = capEnd >= plan.start_date ? windowDaily(ids, plan.start_date, capEnd) : [];
    const pace = budgetPacing(plan, daily, end);
    return {
      ...plan,
      account_name: plan.account_id === "all" ? "全部已连账户" : (names.get(plan.account_id) ?? plan.account_id),
      ...pace,
    };
  });
}

function evaluatedChanges() {
  const end = dataAnchor();
  const names = new Map(accounts().map(a => [a.id, a.name]));
  return q.all("SELECT * FROM change_log WHERE workspace_id = ? ORDER BY effective_date DESC, created_at DESC", WORKSPACE).map(entry => {
    const ids = resolveAccountIds("all", entry.account_id);
    const w = entry.window_days;
    const before = windowDaily(ids, addDays(entry.effective_date, -w), addDays(entry.effective_date, -1));
    const after = windowDaily(ids, entry.effective_date, addDays(entry.effective_date, w - 1));
    const obs = observeChange(before, after, w, end);
    const pctRound = val => (val === null ? null : Math.round(val * 1000) / 10);
    return {
      ...entry,
      account_name: entry.account_id === "all" ? "全部已连账户" : (names.get(entry.account_id) ?? entry.account_id),
      before: obs.before,
      after: obs.after,
      before_days: obs.beforeDays,
      after_days: obs.afterDays,
      status: obs.status,
      status_label: obs.label,
      spend_delta_pct: pctRound(obs.delta("spend")),
      roas_delta_pct: pctRound(obs.delta("roas")),
      cpa_delta_pct: pctRound(obs.delta("cpa")),
    };
  });
}

function bootstrap() {
  const ws = q.one("SELECT * FROM workspace WHERE id = ?", WORKSPACE);
  const accs = accounts();
  const conns = connections();
  const findings = auditHiddenDefaults(accs, conns);
  const alerts = evaluatedAlerts();
  return {
    workspace: ws,
    anchor: dataAnchor(),
    members: members(),
    accounts: accs,
    connections: conns,
    settings: { rules: rules(), targets: targets(), guardrails: guardrails() },
    strategies: strategiesList(),
    alerts,
    budgets: evaluatedBudgets(),
    changes: evaluatedChanges(),
    freshness: freshnessList(),
    health: { summary: summarizeHealth(findings), findings },
    funding: {
      balance: q.one("SELECT balance_after b FROM funding ORDER BY at DESC LIMIT 1")?.b ?? 0,
      rows: q.all("SELECT * FROM funding ORDER BY at DESC"),
    },
    usage: q.all("SELECT * FROM usage WHERE workspace_id = ? ORDER BY metric", WORKSPACE),
    keys: q.all("SELECT id, name, prefix, scopes, status, created_at, last_used_at, rotated_at FROM api_key WHERE workspace_id = ? ORDER BY created_at DESC", WORKSPACE),
    reminders: q.all("SELECT * FROM reminder WHERE workspace_id = ? ORDER BY next_at", WORKSPACE),
    counts: {
      candidates: q.one("SELECT COUNT(*) n FROM candidate WHERE status = 'open'").n,
      drafts: q.one("SELECT COUNT(*) n FROM draft WHERE status = 'pending'").n,
      actions: q.one("SELECT COUNT(*) n FROM action WHERE status = 'queued'").n,
      audit: q.one("SELECT COUNT(*) n FROM audit").n,
      triggeredAlerts: alerts.filter(a => a.state === "triggered").length,
    },
    platformMeta,
  };
}

function metrics(url) {
  const daysParam = Math.min(366, Math.max(1, Number(url.searchParams.get("days") ?? 14)));
  const accountId = url.searchParams.get("account") ?? "all";
  const platform = url.searchParams.get("platform") ?? "all";
  const customStart = url.searchParams.get("start") || "";
  const customEnd = url.searchParams.get("end") || "";
  const anchor = dataAnchor();
  const win = reportWindow(anchor, daysParam, customStart && customEnd ? { start: customStart, end: customEnd } : undefined);
  const start = win.start;
  const end = isoDate(win.end);
  const span = win.days;
  const prevStart = addDays(start, -span);
  const prevEnd = addDays(start, -1);

  const ids = resolveAccountIds(platform, accountId);
  const curDaily = windowDaily(ids, start, end);
  const prevDaily = windowDaily(ids, prevStart, prevEnd);
  const curObserved = curDaily.filter(d => d.coverage > 0);
  const prevObserved = prevDaily.filter(d => d.coverage > 0);
  const curAccountDays = curDaily.reduce((s, d) => s + d.coverage, 0);
  const prevAccountDays = prevDaily.reduce((s, d) => s + d.coverage, 0);
  const expectedAccountDays = span * ids.length;
  const complete = expectedAccountDays > 0 && curAccountDays === expectedAccountDays && prevAccountDays === expectedAccountDays;

  const effectiveGoals = ids.length === 1 && strategiesMap().has(ids[0])
    ? {
        roas: strategiesMap().get(ids[0]).target_roas ?? targets().roas,
        cpa: strategiesMap().get(ids[0]).target_cpa ?? targets().cpa,
        margin: strategiesMap().get(ids[0]).margin ?? null,
      }
    : { ...targets(), margin: null };

  return {
    days: span,
    account: accountId,
    platform,
    custom: Boolean(customStart && customEnd),
    start,
    end,
    prevStart,
    prevEnd,
    timeline: curDaily.map((row, i) => ({
      ...row,
      previousDate: prevDaily[i]?.date ?? null,
      previousSpend: prevDaily[i]?.spend ?? null,
      previousValue: prevDaily[i]?.value ?? null,
      previousConversions: prevDaily[i]?.conversions ?? null,
      previousRoas: prevDaily[i]?.roas ?? null,
      previousCoverage: prevDaily[i]?.coverage ?? 0,
    })),
    current: goalCheck(curObserved, effectiveGoals),
    previous: goalCheck(prevObserved, effectiveGoals),
    complete,
    byAccount: ids.map(id => {
      const accSeries = windowDaily([id], start, end);
      const accStrat = strategiesMap().get(id);
      const accGoals = { roas: accStrat?.target_roas ?? targets().roas, cpa: accStrat?.target_cpa ?? targets().cpa };
      return {
        account_id: id,
        observed_days: accSeries.filter(d => d.coverage > 0).length,
        requested_days: span,
        ...goalCheck(accSeries.filter(d => d.coverage > 0), accGoals),
      };
    }),
    coverage: {
      requested: span,
      observed: curObserved.length,
      accounts: ids.length,
      accountDays: curAccountDays,
      prevAccountDays,
      expectedAccountDays,
      complete,
    },
    goals: effectiveGoals,
  };
}

function dimensions(url) {
  const kind = url.searchParams.get("kind") ?? "terms";
  const accountId = url.searchParams.get("account") ?? "all";
  const platform = url.searchParams.get("platform") ?? "all";
  const ids = resolveAccountIds(platform, accountId);
  if (!ids.length) return [];
  const placeholders = ids.map(() => "?").join(",");
  const rows = q.all(`SELECT * FROM dim_row WHERE kind = ? AND account_id IN (${placeholders}) ORDER BY spend DESC`, kind, ...ids);
  const names = new Map(accounts().map(a => [a.id, a.name]));
  const stratMap = strategiesMap();
  const r = rules();
  return rows.map(row => {
    const strat = stratMap.get(row.account_id) ?? {};
    const zeroLimit = strat.target_cpa ?? r.zeroConversionSpend;
    const roasLimit = strat.target_roas ?? r.productRoas;
    const breakEven = breakEvenRoas(strat.margin);
    const roas = row.spend && row.value !== null && row.value !== undefined ? Math.round((row.value / row.spend) * 100) / 100 : null;
    const flags = [];
    if (row.http_status === "404" || row.http_status === "410") flags.push("落地页 " + row.http_status);
    if (row.stock === "0") flags.push("库存为零");
    if (row.issue) flags.push(row.issue);
    if (kind === "terms" && row.spend >= zeroLimit && row.conversions === 0) flags.push(strat.target_cpa ? `零转化 ≥ 目标CPA $${zeroLimit}` : "零转化高花费");
    if (kind === "creatives" && row.conversions === 0 && row.spend >= zeroLimit) flags.push("零转化素材");
    if (breakEven !== null && row.conversions > 0 && roas !== null && row.spend >= r.zeroConversionSpend && roas < breakEven) flags.push(`低于盈亏线 ${breakEven.toFixed(2)}×`);
    if (kind === "products" && row.spend >= r.productSpend && roas !== null && roas >= roasLimit) flags.push("高回报可扩量");
    return {
      ...row,
      account_name: names.get(row.account_id) ?? row.account_id,
      roas,
      flags,
      cpa: row.conversions && row.conversions > 0 ? Math.round((row.spend / row.conversions) * 100) / 100 : null,
    };
  });
}

function ngramEndpoint(url) {
  const accountId = url.searchParams.get("account") ?? "all";
  const platform = url.searchParams.get("platform") ?? "all";
  const maxN = Math.min(3, Math.max(1, Number(url.searchParams.get("max_n") ?? 3)));
  const lagDays = Math.min(14, Math.max(0, Number(url.searchParams.get("lag_days") ?? 0)));
  const ids = resolveAccountIds(platform, accountId);
  if (!ids.length) return { items: [], targetCpa: rules().zeroConversionSpend, anchor: dataAnchor() };
  const placeholders = ids.map(() => "?").join(",");
  const rows = q.all(`SELECT * FROM dim_row WHERE kind = 'terms' AND account_id IN (${placeholders})`, ...ids);
  const strat = ids.length === 1 ? strategiesMap().get(ids[0]) : null;
  const targetCpa = strat?.target_cpa ?? rules().zeroConversionSpend;
  const anchor = dataAnchor();
  const names = new Map(accounts().map(a => [a.id, a.name]));
  const items = ngrams(rows, { minN: 1, maxN, targetCpa, conversionLagDays: lagDays, anchor }).map(item => ({
    ...item,
    account_name: names.get(item.account_id) ?? item.account_id,
  }));
  return {
    items,
    targetCpa,
    targetSource: strat?.target_cpa ? "账户策略目标 CPA" : "工作区零转化最低花费阈值",
    anchor,
    lagDays,
    maxN,
  };
}

function scan(actor) {
  const rows = q.all("SELECT * FROM dim_row");
  const metricsAll = q.all("SELECT * FROM metric");
  const found = scanCandidates({
    accounts: accounts(),
    rows,
    metrics: metricsAll,
    rules: rules(),
    targets: targets(),
    strategies: strategiesMap(),
  });
  // 清理仍处于 open 状态但不再命中的旧候选，使阈值与账户策略调整即时体现。
  const foundIds = new Set(found.map(item => item.id));
  for (const old of q.all("SELECT id FROM candidate WHERE status = 'open'")) {
    if (!foundIds.has(old.id)) q.run("DELETE FROM candidate WHERE id = ? AND status = 'open'", old.id);
  }
  const existing = new Set(q.all("SELECT id FROM candidate").map(r => r.id));
  let added = 0;
  for (const item of found) {
    if (existing.has(item.id)) {
      q.run("UPDATE candidate SET title = ?, evidence = ?, severity = ?, metric_value = ? WHERE id = ? AND status = 'open'",
        item.title, item.evidence, item.severity, item.metric_value ?? null, item.id);
      continue;
    }
    q.run(
      "INSERT INTO candidate VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      item.id, item.account_id, item.kind, item.ref_id, item.title, item.evidence, item.severity,
      item.action_type, item.metric_label, item.metric_value ?? null, item.metric_unit ?? "USD", "open", nowISO(),
    );
    added += 1;
  }
  audit(actor, "scan.run", "workspace", WORKSPACE, `巡检命中 ${found.length} 条候选，新增 ${added} 条。`);
  return {
    found: found.length,
    added,
    summary: {
      high: found.filter(f => f.severity === "high").length,
      mid: found.filter(f => f.severity === "mid").length,
      spendAtRisk: Math.round(found.filter(f => f.metric_unit === "USD").reduce((s, f) => s + (f.metric_value ?? 0), 0) * 100) / 100,
    },
  };
}

function candidateList(url) {
  const status = url.searchParams.get("status") ?? "all";
  const names = new Map(accounts().map(a => [a.id, a.name]));
  const rows = status === "all"
    ? q.all("SELECT * FROM candidate ORDER BY CASE severity WHEN 'high' THEN 0 ELSE 1 END, metric_value DESC")
    : q.all("SELECT * FROM candidate WHERE status = ? ORDER BY metric_value DESC", status);
  return rows.map(r => ({ ...r, account_name: names.get(r.account_id) ?? r.account_id }));
}

function draftList() {
  const names = new Map(accounts().map(a => [a.id, a.name]));
  return q.all("SELECT * FROM draft ORDER BY created_at DESC").map(d => ({
    ...d,
    payload: d.payload ? JSON.parse(d.payload) : null,
    preflight: d.preflight ? JSON.parse(d.preflight) : null,
    account_name: names.get(d.account_id) ?? d.account_id,
    action: q.one("SELECT * FROM action WHERE draft_id = ?", d.id) ?? null,
  }));
}

function defaultPayload(actionType, candidate) {
  if (actionType === "add_negative") return { matchType: "EXACT", scope: "campaign", brandReviewed: false, term: candidate?.title?.replace(/^否词候选 · /, "") ?? "" };
  if (actionType === "scale_budget") return { deltaPct: 20, fromDaily: 96, toDaily: 115 };
  if (actionType === "pause_entity") return { pauseUntil: null, budgetFreeze: true };
  if (actionType === "fix_landing") return { target: "landing_url", note: "恢复 200 后再放开投放" };
  if (actionType === "fix_setting") return { target: "inventory_feed", note: "补齐尺码库存后重新提交" };
  if (actionType === "rotate_creative") return { retire: true, replaceWith: "备用素材组 B" };
  return { note: "结构复核" };
}

function createDraft(body, actor) {
  const candidate = body.candidate_id ? q.one("SELECT * FROM candidate WHERE id = ?", body.candidate_id) : null;
  if (body.candidate_id && !candidate) throw new Error("候选不存在。");
  const accountId = candidate?.account_id ?? body.account_id;
  const account = q.one("SELECT * FROM ad_account WHERE id = ?", accountId);
  if (!account) throw new Error("账户不存在。");
  const actionType = body.action_type ?? candidate?.action_type ?? "pause_entity";
  const payload = body.payload ?? defaultPayload(actionType, candidate);
  const draft = {
    id: uid("draft"), candidate_id: candidate?.id ?? null, account_id: accountId, action_type: actionType,
    entity_type: body.entity_type ?? (actionType === "add_negative" ? "search_term" : "campaign"),
    entity_id: body.entity_id ?? (candidate?.ref_id ?? account.external_id),
    summary: body.summary ?? candidate?.title ?? "手工草稿",
    payload, reason: body.reason ?? candidate?.evidence ?? "",
    metric_label: candidate?.metric_label, metric_value: candidate?.metric_value, metric_unit: candidate?.metric_unit,
    status: "pending", created_by: actor, created_at: nowISO(),
  };
  const conn = q.one("SELECT * FROM connection WHERE platform = ?", account.platform);
  const result = preflight({ draft, account, connection: conn, guardrails: guardrails(), rules: rules() });
  q.run(
    "INSERT INTO draft VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    draft.id, draft.candidate_id, draft.account_id, draft.action_type, draft.entity_type, draft.entity_id,
    draft.summary, JSON.stringify(payload), draft.reason, draft.status, JSON.stringify(result), actor, draft.created_at, null, null,
  );
  if (candidate) q.run("UPDATE candidate SET status = 'drafted' WHERE id = ?", candidate.id);
  audit(actor, "draft.created", "draft", draft.id, `${draft.summary}｜预检 ${result.ok ? "通过" : "未通过"}`);
  return { draft: draftList().find(d => d.id === draft.id), preflight: result };
}

function approveDraft(id, body, actor) {
  const draft = q.one("SELECT * FROM draft WHERE id = ?", id);
  if (!draft) throw new Error("草稿不存在。");
  if (draft.status !== "pending") throw new Error("只有待审批草稿可以审批。");
  const g = guardrails();
  const approver = body.approver ?? actor;
  if (g.requireDualApproval && approver === draft.created_by) {
    return { needsSecondApprover: true, message: "已开启双人审批：创建人与审批人需为不同成员。", draft: draftList().find(d => d.id === id) };
  }
  q.run("UPDATE draft SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?", approver, nowISO(), id);
  const actionId = uid("act");
  q.run("INSERT INTO action VALUES (?,?,?,?,?,?,?)", actionId, id, "queued", null, "", null, "");
  audit(approver, "draft.approved", "draft", id, draft.summary);
  return { draft: draftList().find(d => d.id === id), actionId };
}

function rejectDraft(id, body, actor) {
  const draft = q.one("SELECT * FROM draft WHERE id = ?", id);
  if (!draft) throw new Error("草稿不存在。");
  q.run("UPDATE draft SET status = 'rejected' WHERE id = ?", id);
  if (draft.candidate_id) q.run("UPDATE candidate SET status = 'open' WHERE id = ?", draft.candidate_id);
  audit(actor, "draft.rejected", "draft", id, `${body?.note ?? "退回重做"}｜${draft.summary}`);
  return { draft: draftList().find(d => d.id === id) };
}

function executeAction(id, actor) {
  const action = q.one("SELECT * FROM action WHERE id = ?", id);
  if (!action) throw new Error("执行记录不存在。");
  const draft = q.one("SELECT * FROM draft WHERE id = ?", action.draft_id);
  if (draft.status !== "approved") throw new Error("草稿尚未批准，执行在写入前停止。");
  const conn = q.one("SELECT * FROM connection WHERE platform = (SELECT platform FROM ad_account WHERE id = ?)", draft.account_id);
  if (conn && conn.status === "expired") throw new Error("平台授权已过期，执行在写入前停止。");
  const effectiveDate = dataAnchor();
  const result = {
    channel: "sandbox-writeback", platform: conn?.platform ?? "local", api: "controlled_action_execute",
    effectiveDate,
    request: { entityType: draft.entity_type, entityId: draft.entity_id, action: draft.action_type, payload: JSON.parse(draft.payload) },
    receipt: { ok: true, simulated: true, objectId: "sandbox-" + Math.random().toString(36).slice(2, 9), confirmedAt: nowISO() },
    note: "本地沙箱写回：不触达真实广告平台，已同步记入优化变更日志。",
  };
  q.run("UPDATE action SET status = 'executed', executed_at = ?, result = ? WHERE id = ?", nowISO(), JSON.stringify(result), id);
  q.run("UPDATE draft SET status = 'executed' WHERE id = ?", draft.id);
  if (draft.candidate_id) q.run("UPDATE candidate SET status = 'executed' WHERE id = ?", draft.candidate_id);
  const kindMap = { add_negative: "否定关键词", scale_budget: "预算", rotate_creative: "素材", fix_setting: "开关修复", pause_entity: "商品", fix_landing: "其他" };
  q.run(
    "INSERT INTO change_log VALUES (?,?,?,?,?,?,?,?,?)",
    uid("chg"), WORKSPACE, draft.account_id, effectiveDate, kindMap[draft.action_type] ?? "其他", draft.summary, 3, id, nowISO(),
  );
  audit(actor, "action.executed", "action", id, `沙箱写回 ${draft.action_type} · ${draft.summary}`);
  return { action: q.one("SELECT * FROM action WHERE id = ?", id), result };
}

// 基于已存 metric 表计算生效日前后 3 天真实观测值；未满窗口时不捏造涨跌幅。
function observeAction(id, actor) {
  const action = q.one("SELECT * FROM action WHERE id = ?", id);
  if (!action) throw new Error("执行记录不存在。");
  if (action.status !== "executed" && action.status !== "observed") throw new Error("只有已执行的变更可以观察。");
  const draft = q.one("SELECT * FROM draft WHERE id = ?", action.draft_id);
  const parsedResult = action.result ? JSON.parse(action.result) : {};
  const effectiveDate = parsedResult.effectiveDate ?? dataAnchor();
  const w = 3;
  const before = windowDaily([draft.account_id], addDays(effectiveDate, -w), addDays(effectiveDate, -1));
  const after = windowDaily([draft.account_id], effectiveDate, addDays(effectiveDate, w - 1));
  const obs = observeChange(before, after, w, dataAnchor());
  const pctRound = val => (val === null ? null : Math.round(val * 1000) / 10);
  const observation = {
    window: `生效日 ${effectiveDate} 前后各 ${w} 天`,
    beforeDays: obs.beforeDays,
    afterDays: obs.afterDays,
    spendDeltaPct: pctRound(obs.delta("spend")),
    cpaDeltaPct: pctRound(obs.delta("cpa")),
    roasDeltaPct: pctRound(obs.delta("roas")),
    verdict: obs.status === "ready"
      ? `前后 ${w} 天覆盖完整，可评估实际波动`
      : `观测中（生效前 ${obs.beforeDays}/${w} 天 vs 生效后 ${obs.afterDays}/${w} 天），覆盖未满暂不计算涨跌`,
    note: "严格读取已存账户日报对比，不补充或估算未到达日期。",
  };
  q.run("UPDATE action SET status = 'observed', observed_at = ?, observation = ? WHERE id = ?", nowISO(), JSON.stringify(observation), id);
  audit(actor, "action.observed", "action", id, observation.verdict);
  return { action: q.one("SELECT * FROM action WHERE id = ?", id), observation };
}

function createKey(body, actor) {
  const scopes = Array.isArray(body.scopes) && body.scopes.length ? body.scopes : ["read:metrics", "read:candidates"];
  const secret = "grav_live_" + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
  const id = uid("key");
  q.run(
    "INSERT INTO api_key VALUES (?,?,?,?,?,?,?,?,?,?)",
    id, WORKSPACE, body.name ?? "新工作密钥", "grav_live_" + secret.slice(10, 14),
    "sha256:" + secret.slice(10, 26), scopes.join(","), "active", nowISO(), null, null,
  );
  audit(actor, "key.created", "api_key", id, "创建密钥，范围 " + scopes.join(","));
  return { id, secret, scopes, notice: "密钥原文仅显示这一次，关闭后无法再次查看。" };
}

function keyAction(id, kind, actor) {
  const key = q.one("SELECT * FROM api_key WHERE id = ?", id);
  if (!key) throw new Error("密钥不存在。");
  if (kind === "revoke") {
    q.run("UPDATE api_key SET status = 'revoked' WHERE id = ?", id);
    audit(actor, "key.revoked", "api_key", id, key.name + " 已撤销");
    return { ok: true };
  }
  const secret = "grav_live_" + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
  q.run(
    "UPDATE api_key SET secret = ?, prefix = ?, status = 'active', rotated_at = ? WHERE id = ?",
    "sha256:" + secret.slice(10, 26), "grav_live_" + secret.slice(10, 14), nowISO(), id,
  );
  audit(actor, "key.rotated", "api_key", id, key.name + " 已轮换");
  return { secret, notice: "旧密钥立即失效，新密钥仅显示这一次。" };
}

function mcpTest(body, actor) {
  const tool = body.tool ?? "customer_metric_summary";
  const accountId = body.account ?? accounts()[0]?.id;
  const conn = q.one("SELECT status FROM connection WHERE platform = (SELECT platform FROM ad_account WHERE id = ?)", accountId);
  if (conn?.status === "expired") return { ok: false, error: "authorization_expired", message: "该账户平台授权已过期，读取在调用前停止。" };
  const m = metrics(new URL("http://x/?days=" + (body.days ?? 7) + "&account=" + encodeURIComponent(accountId)));
  q.run("UPDATE api_key SET last_used_at = ? WHERE status = 'active'", nowISO());
  audit(actor, "mcp." + tool, "api_key", "key-live", `warehouse_only 读取 ${accountId} ${m.days} 天`);
  return { ok: true, tool, account: accountId, source_policy: "warehouse_only", coverage: m.coverage, current: m.current, note: "只读已存数据；未触发实时采集，未写入广告。" };
}

function buildBrief(url) {
  const kind = url.searchParams.get("kind") ?? "week";
  const anchor = url.searchParams.get("anchor") || dataAnchor();
  const platform = url.searchParams.get("platform") ?? "all";
  const accountId = url.searchParams.get("account") ?? "all";
  const period = naturalPeriod(kind, anchor);
  const ids = resolveAccountIds(platform, accountId);
  const curDaily = windowDaily(ids, period.start, period.end);
  const prevDaily = windowDaily(ids, period.prevStart, period.prevEnd);
  const span = daysBetween(period.start, period.end);
  const curAccountDays = curDaily.reduce((s, d) => s + d.coverage, 0);
  const prevAccountDays = prevDaily.reduce((s, d) => s + d.coverage, 0);
  const expected = span * ids.length;
  const complete = expected > 0 && curAccountDays === expected && prevAccountDays === expected;
  const curTotals = sums(curDaily.filter(d => d.coverage > 0));
  const prevTotals = sums(prevDaily.filter(d => d.coverage > 0));
  const deltaPct = key => (complete && prevTotals[key] && curTotals[key] !== null ? Math.round(((curTotals[key] / prevTotals[key]) - 1) * 1000) / 10 : null);
  const openCands = candidateList(new URL("http://x/?status=open")).filter(c => ids.includes(c.account_id)).slice(0, 6);
  const triggeredAlerts = evaluatedAlerts().filter(a => a.state === "triggered");
  const ws = q.one("SELECT * FROM workspace WHERE id = ?", WORKSPACE);
  const selectedNames = accounts().filter(a => ids.includes(a.id)).map(a => a.name);

  const risks = [
    !complete && `本期覆盖 ${curAccountDays}/${expected} 个账户日、基线期 ${prevAccountDays}/${expected} 个账户日；覆盖不完整，跨期变化率已留空。`,
    ids.length > 1 && "当前合并了多个广告账户，各平台归因转化可能重复记功，不等同于店铺去重订单或净利润。",
    triggeredAlerts.length > 0 && `当前有 ${triggeredAlerts.length} 条自定义指标告警处于触发状态。`,
  ].filter(Boolean);
  if (!risks.length) risks.push("两期自然窗口账户日覆盖完整；执行预算或出价调整前仍建议与源平台导出核对。");

  const plans = [
    !complete && "在「已连广告户」核对落后或过期的平台连接并补齐缺失日期导出。",
    openCands[0] && `优先复核并生成受控草稿：「${openCands[0].title}」（${openCands[0].evidence}）。`,
    "在「优化审批与导出」完成双人审批，并将已执行变更纳入前后等长窗口效果观测。",
  ].filter(Boolean);

  return {
    kind,
    anchor,
    period,
    workspace: ws,
    accounts: selectedNames,
    coverage: { curAccountDays, prevAccountDays, expected, complete },
    current: curTotals,
    previous: prevTotals,
    deltas: {
      spend: deltaPct("spend"),
      value: deltaPct("value"),
      conversions: deltaPct("conversions"),
      roas: deltaPct("roas"),
      cpa: deltaPct("cpa"),
    },
    candidates: openCands,
    risks,
    plans,
  };
}

function briefHtml(brief) {
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = v => (v === null || v === undefined ? "—" : "$" + Number(v).toFixed(2));
  const ratio = v => (v === null || v === undefined ? "—" : Number(v).toFixed(2) + "×");
  const pct = v => (v === null || v === undefined ? "—" : (v > 0 ? "+" : "") + v.toFixed(1) + "%");
  const titleMap = { day: "自然日优化简报", week: "自然周优化简报", month: "自然月优化简报" };
  const title = `${titleMap[brief.kind] ?? "优化简报"} · ${brief.period.start} 至 ${brief.period.end}`;
  const rows = [
    ["广告花费", money(brief.current.spend), money(brief.previous.spend), pct(brief.deltas.spend)],
    ["归因转化价值", money(brief.current.value), money(brief.previous.value), pct(brief.deltas.value)],
    ["平台归因转化", brief.current.conversions ?? "—", brief.previous.conversions ?? "—", pct(brief.deltas.conversions)],
    ["归因 ROAS", ratio(brief.current.roas), ratio(brief.previous.roas), pct(brief.deltas.roas)],
    ["转化成本 CPA", money(brief.current.cpa), money(brief.previous.cpa), pct(brief.deltas.cpa)],
  ];
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: light; font: 15px/1.6 "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif; color: #0f172a; }
  body { max-width: 56rem; margin: 2rem auto; padding: 0 1.25rem; background: #fff; }
  header { border-bottom: 2px solid #0f172a; padding-bottom: .9rem; margin-bottom: 1.4rem; }
  h1 { margin: 0 0 .35rem; font-size: 1.55rem; }
  h2 { margin: 1.45rem 0 .5rem; font-size: 1.08rem; }
  p, li { margin: .3rem 0; }
  .meta { color: #475569; font-size: .9rem; }
  table { width: 100%; border-collapse: collapse; margin: .6rem 0 1rem; font-size: .92rem; }
  th, td { padding: .55rem .5rem; border-bottom: 1px solid #e2e8f0; text-align: left; }
  th { background: #f3f5f8; color: #475569; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  footer { margin-top: 2rem; padding-top: .8rem; border-top: 1px solid #e2e8f0; color: #475569; font-size: .85rem; }
  @media print { body { margin: 0; max-width: none; } }
</style>
</head>
<body>
  <header>
    <h1>${esc(title)}</h1>
    <p class="meta">工作区：${esc(brief.workspace?.name)} · 时区：${esc(brief.workspace?.timezone)} · 币种：${esc(brief.workspace?.currency)} · 归因窗口：${esc(brief.workspace?.attribution_window)}</p>
    <p class="meta">纳入账户（${brief.accounts.length}）：${esc(brief.accounts.join("、") || "无")}</p>
    <p class="meta">账户日覆盖：本期 ${brief.coverage.curAccountDays}/${brief.coverage.expected}，基线期（${brief.period.prevStart} 至 ${brief.period.prevEnd}）${brief.coverage.prevAccountDays}/${brief.coverage.expected}</p>
  </header>
  <section>
    <h2>核心指标同口径对照</h2>
    <table>
      <thead><tr><th>指标</th><th class="num">本期（${brief.period.start} 至 ${brief.period.end}）</th><th class="num">基线期（${brief.period.prevStart} 至 ${brief.period.prevEnd}）</th><th class="num">变化率</th></tr></thead>
      <tbody>${rows.map(([k, a, b, d]) => `<tr><td>${esc(k)}</td><td class="num">${esc(a)}</td><td class="num">${esc(b)}</td><td class="num">${esc(d)}</td></tr>`).join("")}</tbody>
    </table>
  </section>
  <section>
    <h2>本期行动计划</h2>
    <ul>${brief.plans.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
  </section>
  <section>
    <h2>重点待复核候选（${brief.candidates.length}）</h2>
    ${brief.candidates.length ? `<ul>${brief.candidates.map(c => `<li><strong>${esc(c.title)}</strong>（${esc(c.account_name)}）：${esc(c.evidence)}</li>`).join("")}</ul>` : "<p>当前范围内无待处理异常候选。</p>"}
  </section>
  <section>
    <h2>数据口径与风险提示</h2>
    <ul>${brief.risks.map(item => `<li>${esc(item)}</li>`).join("")}</ul>
  </section>
  <footer>本地生成于 ${new Date().toISOString().slice(0, 10)} · 按 Ctrl+P / Cmd+P 可直接打印或另存为 PDF。</footer>
</body>
</html>`;
}

function csvSafeCell(v) {
  const text = String(v ?? "");
  const guarded = typeof v === "string" && /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

function formatCsv(rows) {
  return rows.map(row => row.map(csvSafeCell).join(",")).join("\r\n");
}

function approvedNegativeItems(accountFilter = "all") {
  return draftList()
    .filter(d => d.action_type === "add_negative" && ["approved", "executed", "observed"].includes(d.status) && (accountFilter === "all" || d.account_id === accountFilter))
    .map(d => ({
      keyword: d.payload?.term || d.summary.replace(/^(否词候选|否词|词组否词)\s*·\s*/, ""),
      match: String(d.payload?.matchType ?? "EXACT").toLowerCase() === "phrase" ? "phrase" : "exact",
    }))
    .filter(item => item.keyword);
}

function exportCsv(url) {
  const kind = url.searchParams.get("kind") ?? "audit";
  if (kind === "google-negatives" || kind === "amazon-negatives") {
    const format = kind === "google-negatives" ? "google" : "amazon";
    const campaign = url.searchParams.get("campaign") || "Search - NonBrand";
    const accountFilter = url.searchParams.get("account") || "all";
    const items = approvedNegativeItems(accountFilter);
    return { filename: `${kind}.csv`, content: formatCsv(bulkRows(format, items, campaign)) };
  }
  if (kind === "candidates") {
    const rows = q.all("SELECT * FROM candidate ORDER BY severity, metric_value DESC");
    return {
      filename: "candidates.csv",
      content: formatCsv([
        ["id", "severity", "kind", "title", "account", "metric_label", "metric_value", "status"],
        ...rows.map(r => [r.id, r.severity, r.kind, r.title, r.account_id, r.metric_label, r.metric_value, r.status]),
      ]),
    };
  }
  if (kind === "review") {
    const rows = draftList();
    return {
      filename: "review.csv",
      content: formatCsv([
        ["id", "action_type", "summary", "status", "created_by", "approved_by", "preflight_ok"],
        ...rows.map(d => [d.id, d.action_type, d.summary, d.status, d.created_by, d.approved_by ?? "", d.preflight?.ok ? "1" : "0"]),
      ]),
    };
  }
  const rows = q.all("SELECT * FROM audit ORDER BY at DESC");
  return {
    filename: "audit.csv",
    content: formatCsv([
      ["at", "actor", "action", "object_type", "object_id", "detail"],
      ...rows.map(r => [r.at, r.actor, r.action, r.object_type, r.object_id, r.detail]),
    ]),
  };
}

function ingestRows(rawRows, actor) {
  const accts = accounts();
  const findAccount = row => accts.find(a => a.platform === row.channel && (a.external_id === row.account || a.id === row.account || a.name === row.account));
  const errors = [];
  let metricRows = 0;
  let dimRows = 0;
  const nullableNum = val => {
    if (val === null || val === undefined || String(val).trim() === "") return null;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  };

  for (const [index, row] of rawRows.entries()) {
    const line = `第 ${index + 1} 行`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date ?? "")) { errors.push(`${line}：日期须为 YYYY-MM-DD`); continue; }
    let account = findAccount(row);
    if (!account && Object.hasOwn(platformMeta, row.channel) && row.account) {
      const slug = encodeURIComponent(String(row.account)).replace(/%/g, "").slice(0, 28);
      const newId = `${row.channel}-import-${slug}`;
      const label = `${platformMeta[row.channel].label} · ${row.account}`;
      q.run(
        "INSERT INTO ad_account VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
        newId, WORKSPACE, row.channel, label, String(row.account), "Asia/Shanghai", "USD", "active", 0,
      );
      account = q.one("SELECT * FROM ad_account WHERE id = ?", newId);
      accts.push(account);
    }
    if (!account) { errors.push(`${line}：找不到账户 ${row.channel} / ${row.account}`); continue; }
    const spend = Number(row.spend);
    const conversions = nullableNum(row.conversions);
    const value = nullableNum(row.value);
    if (!Number.isFinite(spend) || spend < 0 || Number.isNaN(conversions) || Number.isNaN(value)) {
      errors.push(`${line}：指标须为非负数（未知转化或价值可留空）`);
      continue;
    }
    if (row.dimension === "account") {
      q.run(
        "INSERT INTO metric VALUES (?,?,?,?,?,?,?) ON CONFLICT(account_id,date) DO UPDATE SET spend = excluded.spend, value = excluded.value, conversions = excluded.conversions",
        account.id, row.date, Number(row.impressions || 0), Number(row.clicks || 0), spend, conversions, value,
      );
      metricRows += 1;
    } else if (["terms", "products", "creatives"].includes(row.dimension) && row.name) {
      const id = `${row.dimension}-import-${account.id}-${row.date}-${encodeURIComponent(row.name).slice(0, 40)}`;
      q.run(
        "INSERT INTO dim_row VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET spend = excluded.spend, conversions = excluded.conversions, value = excluded.value, http_status = excluded.http_status, stock = excluded.stock, issue = excluded.issue, row_date = excluded.row_date",
        id, account.id, row.dimension, row.name, row.campaign || "导入报表", spend, Number(row.clicks || 0),
        conversions, value, row.http_status ?? "", row.stock ?? "", row.setting_issue ?? row.issue ?? "", "", row.date,
      );
      dimRows += 1;
    } else {
      errors.push(`${line}：维度须为 account / terms / products / creatives 且明细名称不能为空`);
    }
  }
  audit(actor, "data.imported", "workspace", WORKSPACE, `导入 ${metricRows} 行指标、${dimRows} 行明细，失败 ${errors.length} 行`);
  return { imported: metricRows + dimRows, metricRows, dimRows, errors };
}

export async function handle(req, res, url) {
  const path = url.pathname;
  if (!path.startsWith("/api/")) return false;
  const rawActor = req.headers["x-actor"];
  const actor = rawActor ? decodeURIComponent(rawActor) : "林夏";
  const method = req.method;
  try {
    if (method === "GET" && path === "/api/bootstrap") return json(res, 200, bootstrap()), true;
    if (method === "GET" && path === "/api/metrics") return json(res, 200, metrics(url)), true;
    if (method === "GET" && path === "/api/dimensions") return json(res, 200, dimensions(url)), true;
    if (method === "GET" && path === "/api/ngrams") return json(res, 200, ngramEndpoint(url)), true;
    if (method === "GET" && path === "/api/candidates") return json(res, 200, candidateList(url)), true;
    if (method === "GET" && path === "/api/drafts") return json(res, 200, draftList()), true;
    if (method === "GET" && path === "/api/freshness") {
      return json(res, 200, freshnessList(url.searchParams.get("start"), url.searchParams.get("end"))), true;
    }
    if (method === "GET" && path === "/api/brief") {
      const brief = buildBrief(url);
      if (url.searchParams.get("format") === "html") {
        const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
        if (url.searchParams.get("download") === "1") {
          headers["Content-Disposition"] = `attachment; filename="brief-${brief.kind}-${brief.period.end}.html"`;
        }
        res.writeHead(200, headers);
        return res.end(briefHtml(brief)), true;
      }
      return json(res, 200, brief), true;
    }
    if (method === "GET" && path === "/api/health") {
      const findings = auditHiddenDefaults(accounts(), connections());
      return json(res, 200, { summary: summarizeHealth(findings), findings }), true;
    }
    if (method === "GET" && path === "/api/audit") return json(res, 200, q.all("SELECT * FROM audit ORDER BY at DESC LIMIT 200")), true;
    if (method === "GET" && path === "/api/export") {
      const { filename, content } = exportCsv(url);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      });
      return res.end("\uFEFF" + content), true;
    }

    if (method === "POST" && path === "/api/import") {
      const body = await readBody(req);
      if (typeof body.csv === "string") {
        const normalized = normalizeImport(body.csv, platformMeta);
        return json(res, 200, ingestRows(normalized, actor)), true;
      }
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) throw new Error("没有可导入的行。");
      return json(res, 200, ingestRows(rows, actor)), true;
    }

    if (method === "POST" && path === "/api/strategies") {
      const body = await readBody(req);
      if (!body.account_id) throw new Error("请选择账户。");
      const values = normalizeStrategy({ targetCpa: body.targetCpa, targetRoas: body.targetRoas, margin: body.margin });
      if (Object.values(values).every(v => v === null)) {
        q.run("DELETE FROM account_strategy WHERE account_id = ?", body.account_id);
        audit(actor, "strategy.cleared", "ad_account", body.account_id, "清除账户独立策略目标");
      } else {
        q.run(
          "INSERT INTO account_strategy VALUES (?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET target_cpa = excluded.target_cpa, target_roas = excluded.target_roas, margin = excluded.margin, updated_at = excluded.updated_at",
          body.account_id, values.targetCpa, values.targetRoas, values.margin, nowISO(),
        );
        audit(actor, "strategy.saved", "ad_account", body.account_id, `CPA=${values.targetCpa ?? "—"} ROAS=${values.targetRoas ?? "—"} 毛利率=${values.margin ?? "—"}%`);
      }
      return json(res, 200, { strategies: strategiesList() }), true;
    }

    if (method === "POST" && path === "/api/alerts") {
      const body = await readBody(req);
      const val = normalizeAlert({ account: body.account_id ?? body.account, metric: body.metric, comparator: body.comparator, threshold: body.threshold, days: body.days });
      const id = uid("alr");
      q.run("INSERT INTO alert_rule VALUES (?,?,?,?,?,?,?,?)", id, WORKSPACE, val.account, val.metric, val.comparator, val.threshold, val.days, nowISO());
      audit(actor, "alert.created", "alert_rule", id, `${val.account} 近 ${val.days} 天 ${val.metric} ${val.comparator} ${val.threshold}`);
      return json(res, 200, { alerts: evaluatedAlerts() }), true;
    }
    let m = path.match(/^\/api\/alerts\/([^/]+)\/delete$/);
    if ((method === "POST" || method === "DELETE") && m) {
      const id = decodeURIComponent(m[1]);
      q.run("DELETE FROM alert_rule WHERE id = ?", id);
      audit(actor, "alert.deleted", "alert_rule", id, "删除自定义告警规则");
      return json(res, 200, { alerts: evaluatedAlerts() }), true;
    }

    if (method === "POST" && path === "/api/budgets") {
      const body = await readBody(req);
      const val = normalizeBudget({ account: body.account_id ?? body.account, amount: body.amount, start: body.start_date ?? body.start, end: body.end_date ?? body.end });
      const id = uid("bud");
      q.run("INSERT INTO budget_plan VALUES (?,?,?,?,?,?,?)", id, WORKSPACE, val.account, val.amount, val.start, val.end, nowISO());
      audit(actor, "budget.created", "budget_plan", id, `${val.account} $${val.amount} (${val.start} 至 ${val.end})`);
      return json(res, 200, { budgets: evaluatedBudgets() }), true;
    }
    m = path.match(/^\/api\/budgets\/([^/]+)\/delete$/);
    if ((method === "POST" || method === "DELETE") && m) {
      const id = decodeURIComponent(m[1]);
      q.run("DELETE FROM budget_plan WHERE id = ?", id);
      audit(actor, "budget.deleted", "budget_plan", id, "删除预算计划");
      return json(res, 200, { budgets: evaluatedBudgets() }), true;
    }

    if (method === "POST" && path === "/api/changes") {
      const body = await readBody(req);
      const val = normalizeChange({ account: body.account_id ?? body.account, date: body.effective_date ?? body.date, kind: body.kind, description: body.description, window: body.window_days ?? body.window });
      const id = uid("chg");
      q.run("INSERT INTO change_log VALUES (?,?,?,?,?,?,?,?,?)", id, WORKSPACE, val.account, val.date, val.kind, val.description, val.window, null, nowISO());
      audit(actor, "change.logged", "change_log", id, `${val.date} ${val.kind}：${val.description}`);
      return json(res, 200, { changes: evaluatedChanges() }), true;
    }
    m = path.match(/^\/api\/changes\/([^/]+)\/delete$/);
    if ((method === "POST" || method === "DELETE") && m) {
      const id = decodeURIComponent(m[1]);
      q.run("DELETE FROM change_log WHERE id = ?", id);
      audit(actor, "change.deleted", "change_log", id, "删除变更日志");
      return json(res, 200, { changes: evaluatedChanges() }), true;
    }

    if (method === "POST" && path === "/api/scan") { const body = await readBody(req); return json(res, 200, scan(body.actor ?? actor)), true; }
    if (method === "POST" && path === "/api/health/scan") {
      const findings = auditHiddenDefaults(accounts(), connections());
      audit(actor, "hidden_defaults.scanned", "workspace", WORKSPACE, `12 项体检完成，${summarizeHealth(findings).high} 项高风险`);
      return json(res, 200, { summary: summarizeHealth(findings), findings }), true;
    }
    m = path.match(/^\/api\/candidates\/([^/]+)\/preflight$/);
    if (method === "POST" && m) {
      const c = q.one("SELECT * FROM candidate WHERE id = ?", decodeURIComponent(m[1]));
      if (!c) throw new Error("候选不存在。");
      const account = q.one("SELECT * FROM ad_account WHERE id = ?", c.account_id);
      const conn = q.one("SELECT * FROM connection WHERE platform = ?", account.platform);
      const draft = { action_type: c.action_type, payload: defaultPayload(c.action_type, c), metric_label: c.metric_label, metric_value: c.metric_value, metric_unit: c.metric_unit };
      return json(res, 200, preflight({ draft, account, connection: conn, guardrails: guardrails(), rules: rules() })), true;
    }
    if (method === "POST" && path === "/api/drafts") { const body = await readBody(req); return json(res, 200, createDraft(body, body.actor ?? actor)), true; }
    m = path.match(/^\/api\/drafts\/([^/]+)\/(approve|reject)$/);
    if (method === "POST" && m) {
      const body = await readBody(req);
      const id = decodeURIComponent(m[1]);
      const out = m[2] === "approve" ? approveDraft(id, body, actor) : rejectDraft(id, body, actor);
      return json(res, out.needsSecondApprover ? 409 : 200, out), true;
    }
    m = path.match(/^\/api\/actions\/([^/]+)\/(execute|observe)$/);
    if (method === "POST" && m) {
      const id = decodeURIComponent(m[1]);
      const out = m[2] === "execute" ? executeAction(id, actor) : observeAction(id, actor);
      return json(res, 200, out), true;
    }
    if (method === "POST" && path === "/api/keys") { const body = await readBody(req); return json(res, 200, createKey(body, actor)), true; }
    if (method === "POST" && path === "/api/funding/topup") {
      const body = await readBody(req);
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("充值金额需大于零。");
      const balance = Math.round(((q.one("SELECT balance_after b FROM funding ORDER BY at DESC LIMIT 1")?.b ?? 0) + amount) * 100) / 100;
      q.run("INSERT INTO funding VALUES (?,?,?,?,?,?,?,?)", uid("fund"), WORKSPACE, "topup", amount, "USD", body.note ?? "登记充值", nowISO(), balance);
      audit(actor, "funding.topup", "workspace", WORKSPACE, `登记充值 ${amount} USD`);
      return json(res, 200, { balance }), true;
    }
    m = path.match(/^\/api\/connections\/([^/]+)\/refresh$/);
    if (method === "POST" && m) {
      const id = decodeURIComponent(m[1]);
      q.run("UPDATE connection SET last_sync_at = ?, detail = ? WHERE id = ?", nowISO(), "刚刚手工刷新连接状态，只读范围保持不变。", id);
      audit(actor, "connection.refreshed", "connection", id, "刷新连接状态");
      return json(res, 200, q.all("SELECT * FROM connection ORDER BY platform")), true;
    }
    m = path.match(/^\/api\/keys\/([^/]+)\/(rotate|revoke)$/);
    if (method === "POST" && m) return json(res, 200, keyAction(decodeURIComponent(m[1]), m[2], actor)), true;
    if (method === "POST" && path === "/api/mcp/test") { const body = await readBody(req); return json(res, 200, mcpTest(body, actor)), true; }
    if (method === "POST" && path === "/api/settings") {
      const body = await readBody(req);
      if (body.rules) saveSetting("rules", normalizeRules({ ...rules(), ...body.rules }));
      for (const key of ["targets", "guardrails"]) if (body[key]) saveSetting(key, { ...setting(key), ...body[key] });
      if (body.default_page) q.run("UPDATE workspace SET default_page = ? WHERE id = ?", body.default_page, WORKSPACE);
      audit(actor, "settings.saved", "workspace", WORKSPACE, "更新 " + Object.keys(body).filter(k => k !== "actor").join(","));
      return json(res, 200, { rules: rules(), targets: targets(), guardrails: guardrails() }), true;
    }
    m = path.match(/^\/api\/reminders\/([^/]+)$/);
    if (method === "POST" && m) {
      const body = await readBody(req);
      q.run("UPDATE reminder SET enabled = ? WHERE id = ?", body.enabled ? 1 : 0, decodeURIComponent(m[1]));
      audit(actor, "reminder.toggled", "reminder", decodeURIComponent(m[1]), body.enabled ? "启用" : "停用");
      return json(res, 200, q.all("SELECT * FROM reminder ORDER BY next_at")), true;
    }
    json(res, 404, { error: "unknown endpoint" });
    return true;
  } catch (error) {
    json(res, 400, { error: error.message });
    return true;
  }
}
