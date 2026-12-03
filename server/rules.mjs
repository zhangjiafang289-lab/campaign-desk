import { breakEvenRoas, defaultRules, sums } from "../public/logic.js";

export { defaultRules };
export const defaultTargets = Object.freeze({ roas: 3.2, cpa: 45 });
export const defaultGuardrails = Object.freeze({ requireDualApproval: true, maxDailyBudgetDeltaPct: 30, blockBrandTermsWithoutReview: true });

export const platformMeta = {
  google: { label: "Google Ads", short: "Google", color: "#2563eb" },
  meta: { label: "Meta Ads", short: "Meta", color: "#0866ff" },
  microsoft: { label: "Microsoft Ads", short: "Microsoft", color: "#0078d4" },
  tiktok: { label: "TikTok Ads", short: "TikTok", color: "#111827" },
  pinterest: { label: "Pinterest", short: "Pinterest", color: "#be123c" },
  linkedin: { label: "LinkedIn Ads", short: "LinkedIn", color: "#0a66c2" },
  criteo: { label: "Criteo", short: "Criteo", color: "#c2410c" },
  amazon: { label: "Amazon Ads", short: "Amazon", color: "#b45309" },
  mediago: { label: "MediaGo", short: "MediaGo", color: "#0f766e" },
};

export const hiddenDefaults = [
  { id: "gdn-partner", platform: "google", name: "搜索伙伴网络默认开启", detail: "搜索广告默认向伙伴站点分发，点击质量不可控。", observed: "已开启", severity: "high", remediation: "关闭伙伴网络或单独建组并加否定词清单。", weight: 0.18 },
  { id: "gdn-display", platform: "google", name: "搜索广告默开展示网络", detail: "预算会被展示位分流，CPA 结构与搜索不一致。", observed: "已开启", severity: "high", remediation: "关闭展示扩展，展示需求走独立 Display 系列。", weight: 0.16 },
  { id: "pmax-assets", platform: "google", name: "PMax 自动生成素材资源", detail: "系统自动拼装标题与图片，品牌表述不受控。", observed: "已开启", severity: "mid", remediation: "关闭自动生成并提交品牌合规素材组。", weight: 0.1 },
  { id: "auto-apply", platform: "google", name: "自动应用建议（全类别）", detail: "系统可自动改价、加词、改出价策略。", observed: "已开启", severity: "high", remediation: "仅保留可审计类别，改价类全部关闭。", weight: 0.12 },
  { id: "broad-expand", platform: "google", name: "广泛匹配近似变体扩展", detail: "关闭后仍会匹配近似变体，导致否词失效。", observed: "已开启", severity: "mid", remediation: "对否词清单使用词组/完全匹配并逐条复核。", weight: 0.08 },
  { id: "meta-asc", platform: "meta", name: "Advantage+ 自动扩量", detail: "预算会自动跨系列迁移，日预算形同虚设。", observed: "已开启", severity: "high", remediation: "关闭自动扩量，改用受控的系列级预算实验。", weight: 0.14 },
  { id: "meta-placements", platform: "meta", name: "自动版位（含 Audience Network）", detail: "低质版位拉高展示、压低转化率。", observed: "已开启", severity: "mid", remediation: "按版位拆分实验，屏蔽低效版位。", weight: 0.07 },
  { id: "meta-expansion", platform: "meta", name: "受众自动扩展", detail: "定向边界被系统放宽，复购人群被稀释。", observed: "已开启", severity: "mid", remediation: "对再营销系列关闭扩展，保留类似受众测试。", weight: 0.06 },
  { id: "msft-bid", platform: "microsoft", name: "自动出价策略升级", detail: "历史系列可能被静默升级到目标 ROAS 出价。", observed: "部分开启", severity: "mid", remediation: "锁定人工/增强 CPC 系列，逐系列确认。", weight: 0.05 },
  { id: "msft-audience", platform: "microsoft", name: "受众网络默认勾选", detail: "新建系列默认勾选受众网络，报表难以分层。", observed: "已开启", severity: "high", remediation: "新建系列模板取消勾选，历史系列逐个核对。", weight: 0.08 },
  { id: "tiktok-smart", platform: "tiktok", name: "智能定向默认开启", detail: "系统自动放宽年龄、地域与兴趣。", observed: "已开启", severity: "mid", remediation: "锁定核心定向，智能定向仅用于测试组。", weight: 0.04 },
  { id: "pin-enhance", platform: "pinterest", name: "素材自动增强", detail: "自动裁切与调色会改变品牌视觉规范。", observed: "未开启", severity: "low", remediation: "保持关闭；如需开启需品牌复核。", weight: 0.01 },
];

export function auditHiddenDefaults(accounts, connections) {
  return hiddenDefaults.map(item => {
    const relevant = accounts.filter(a => a.platform === item.platform);
    const conn = connections.find(c => c.platform === item.platform);
    const reachable = Boolean(conn) && conn.status !== "expired" && relevant.length > 0;
    const exposure = relevant.reduce((sum, a) => sum + a.daily_cap * (0.6 + item.weight), 0);
    const state = !reachable ? "unverified" : item.observed === "未开启" ? "clean" : item.observed === "部分开启" ? "partial" : "open";
    return {
      ...item,
      reachable,
      state,
      accounts: relevant.length,
      exposure: Math.round(exposure * 100) / 100,
      evidence: reachable
        ? `${relevant.length} 个 ${platformMeta[item.platform].label} 账户读到开关值「${item.observed}」，来源为平台配置快照，本次未写入。`
        : `未取得可读连接（${conn ? conn.status : "未连接"}），该项保持未验证，不计入风险敞口。`,
    };
  });
}

export function summarizeHealth(findings) {
  const open = findings.filter(f => f.state === "open" || f.state === "partial");
  return {
    total: findings.length,
    open: open.length,
    high: open.filter(f => f.severity === "high").length,
    exposure: Math.round(open.reduce((sum, f) => sum + f.exposure, 0) * 100) / 100,
    unverified: findings.filter(f => f.state === "unverified").length,
    clean: findings.filter(f => f.state === "clean").length,
  };
}

const round = n => (n === null || n === undefined ? null : Math.round(n * 100) / 100);
export const cpa = row => (row.conversions && row.conversions > 0 ? row.spend / row.conversions : null);

export function scanCandidates({ accounts, rows, metrics, rules, targets, strategies = new Map() }) {
  const byId = new Map(accounts.map(a => [a.id, a]));
  const out = [];
  const push = item => out.push(item);
  const lastSeven = accountId => metrics.filter(m => m.account_id === accountId).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-7);

  for (const row of rows) {
    const account = byId.get(row.account_id);
    if (!account) continue;
    const strat = strategies.get(row.account_id) ?? {};
    const zeroLimit = strat.target_cpa ?? rules.zeroConversionSpend;
    const roasLimit = strat.target_roas ?? rules.productRoas;
    const breakEven = breakEvenRoas(strat.margin);
    const roas = row.value !== null && row.value !== undefined && row.spend > 0 ? row.value / row.spend : null;
    const base = { account_id: row.account_id, ref_id: row.id, kind: row.kind, metric_unit: "USD" };

    if (row.kind === "terms" && row.spend >= zeroLimit && row.conversions === 0) {
      push({
        ...base, id: "c-terms-" + row.id, title: "否词候选 · " + row.name, action_type: "add_negative", severity: "high",
        evidence: `花费 $${round(row.spend)}（≥ ${strat.target_cpa ? `账户目标 CPA $${zeroLimit}` : `阈值 $${zeroLimit}`}）且转化为零，系列「${row.campaign}」；建议先复核品牌变体。`,
        metric_label: "花费", metric_value: round(row.spend), status: "open",
      });
    }
    if (row.stock === "0") {
      push({
        ...base, id: "c-stock-" + row.id, title: "库存为零仍在投放 · " + row.name, action_type: "pause_entity", severity: "high",
        evidence: `报表库存为 0，近 7 天账户花费 $${round(lastSeven(row.account_id).reduce((s, m) => s + m.spend, 0))}。`,
        metric_label: "花费", metric_value: round(row.spend), status: "open",
      });
    }
    if (row.http_status === "404" || row.http_status === "410") {
      push({
        ...base, id: "c-url-" + row.id, title: `落地页 ${row.http_status} · ${row.name}`, action_type: "fix_landing", severity: "high",
        evidence: `着陆页返回 ${row.http_status}，落地页体检在写入前停止。`,
        metric_label: "花费", metric_value: round(row.spend), status: "open",
      });
    }
    if (row.issue) {
      push({
        ...base, id: "c-issue-" + row.id, title: "配置异常 · " + row.name, action_type: "fix_setting", severity: "mid",
        evidence: `${row.issue}；商品页仍可购买，需先修配置再谈出价。`,
        metric_label: "花费", metric_value: round(row.spend), status: "open",
      });
    }
    if (breakEven !== null && row.conversions > 0 && roas !== null && row.spend >= rules.zeroConversionSpend && roas < breakEven) {
      push({
        ...base, id: "c-loss-" + row.id, title: "低于盈亏平衡线 · " + row.name, action_type: "review_structure", severity: "high", metric_unit: "x",
        evidence: `ROAS ${round(roas)}× 低于账户毛利率 ${strat.margin}% 对应的盈亏平衡线 ${round(breakEven)}×（花费 $${round(row.spend)}）。`,
        metric_label: "ROAS", metric_value: round(roas), status: "open",
      });
    }
    if (row.kind === "products" && row.spend >= rules.productSpend && roas !== null && roas >= roasLimit) {
      push({
        ...base, id: "c-scale-" + row.id, title: "高回报商品 · " + row.name, action_type: "scale_budget", severity: "mid", metric_unit: "x",
        evidence: `花费 $${round(row.spend)}，ROAS ${round(roas)}×，达到${strat.target_roas ? `账户目标 ${roasLimit}×` : `高回报阈值 ${roasLimit}×（工作区目标 ${targets.roas}×）`}。`,
        metric_label: "ROAS", metric_value: round(roas), status: "open",
      });
    }
    if (row.kind === "creatives" && row.spend >= zeroLimit && row.conversions === 0) {
      push({
        ...base, id: "c-zero-" + row.id, title: "零转化素材 · " + row.name, action_type: "pause_entity", severity: "high",
        evidence: `花费 $${round(row.spend)} 且转化为零，素材组「${row.campaign}」。`,
        metric_label: "花费", metric_value: round(row.spend), status: "open",
      });
    }
  }

  for (const account of accounts) {
    const series = metrics.filter(m => m.account_id === account.id && m.conversions !== null).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (series.length < 14) continue;
    const recent = series.slice(-7).reduce((acc, m) => ({ spend: acc.spend + m.spend, conv: acc.conv + m.conversions }), { spend: 0, conv: 0 });
    const prior = series.slice(-14, -7).reduce((acc, m) => ({ spend: acc.spend + m.spend, conv: acc.conv + m.conversions }), { spend: 0, conv: 0 });
    if (!recent.conv || !prior.conv) continue;
    const now = recent.spend / recent.conv;
    const before = prior.spend / prior.conv;
    const lift = ((now - before) / before) * 100;
    if (lift >= rules.creativeIncrease) {
      push({
        id: "c-cpa-" + account.id, account_id: account.id, ref_id: account.id, kind: "account",
        title: "账户 CPA 抬升 · " + account.name, action_type: "review_structure", severity: "mid",
        metric_label: "CPA", metric_value: round(now), metric_unit: "USD",
        evidence: `近 7 天 CPA $${round(now)}，前 7 天 $${round(before)}，涨幅 ${round(lift)}%，超过 ${rules.creativeIncrease}% 阈值。`,
        status: "open",
      });
    }
  }
  return out;
}

export function preflight({ draft, account, connection, guardrails, rules }) {
  const checks = [];
  const add = (label, ok, note) => checks.push({ label, ok, note });
  add("账户可读", Boolean(account) && account.status === "active", account ? `${account.platform} · ${account.name}` : "账户不存在或已停用");
  add("连接状态", Boolean(connection) && connection.status !== "expired", connection ? `${connection.status} · ${connection.mode}` : "无连接记录");
  if (draft.action_type === "add_negative") {
    const reviewed = Boolean(draft.payload?.brandReviewed);
    add("品牌变体已复核", reviewed || !guardrails.blockBrandTermsWithoutReview, reviewed ? "已确认非品牌词" : "品牌词保护开启，需标注复核");
  }
  if (draft.action_type === "scale_budget") {
    const delta = Number(draft.payload?.deltaPct ?? 0);
    add("预算幅度合规", delta <= guardrails.maxDailyBudgetDeltaPct, `变更 ${delta}%，上限 ${guardrails.maxDailyBudgetDeltaPct}%`);
  }
  add(
    "规则阈值匹配",
    draft.metric_value === null || draft.metric_value === undefined || draft.metric_unit === "x" || Number(draft.metric_value) >= Number(rules.zeroConversionSpend),
    draft.metric_label ? `${draft.metric_label} ${draft.metric_value ?? "—"} ${draft.metric_unit ?? ""}` : "无指标",
  );
  return { ok: checks.every(c => c.ok), checks, checkedAt: new Date().toISOString() };
}

export function goalCheck(metrics, targets) {
  const total = sums(metrics);
  return {
    spend: round(total.spend),
    value: round(total.value),
    conversions: round(total.conversions),
    roas: round(total.roas),
    cpa: round(total.cpa),
    roasOk: total.roas !== null && total.roas >= targets.roas,
    cpaOk: total.cpa !== null && total.cpa <= targets.cpa,
  };
}
