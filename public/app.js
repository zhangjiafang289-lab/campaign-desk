import { alertComparators, alertMetrics, changeKinds, parseCsv, reportWindow } from "./logic.js";

const $ = sel => document.querySelector(sel);
const view = $("#view");
const h = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const moneyFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const money = v => (v === null || v === undefined || Number.isNaN(v) ? "-" : moneyFmt.format(v));
const plain = v => (v === null || v === undefined ? "-" : num.format(v));
const pct = v => (v === null || v === undefined ? "-" : (v > 0 ? "+" : "") + num.format(Math.round(v * 10) / 10) + "%");
const ratio = v => (v === null || v === undefined ? "-" : (Math.round(v * 100) / 100).toFixed(2) + "×");
const icon = (id, cls = "") => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;

const NAV = [
  { group: "日常盯盘与调优", items: [
    { id: "overview", label: "投放概览", icon: "grid" },
    { id: "workbench", label: "优化师工作台", icon: "sliders" },
  ]},
  { group: "优化审批与导出", items: [{ id: "review", label: "优化审批与导出", icon: "check" }] },
  { group: "账户、连接与资金", items: [
    { id: "accounts", label: "已连广告户", icon: "link" },
    { id: "connections", label: "平台授权连接", icon: "plug" },
    { id: "funding", label: "企业预付美金户", icon: "wallet" },
  ]},
  { group: "AI 接入与扩展", items: [{ id: "connectors", label: "AI 连接器", icon: "spark" }] },
  { group: "工作区与治理", items: [
    { id: "billing", label: "套餐与账单", icon: "card" },
    { id: "settings", label: "工作区设置", icon: "gear" },
  ]},
];
const PAGES = {
  overview: { title: "投放概览", sub: "跨渠道花费、归因价值、预算消耗进度与目标达成，按账户时区核对口径。" },
  workbench: { title: "优化师工作台", sub: "跨渠道账户巡检、N-gram 搜索词聚合、商品与素材分析、批量创编及自然周期简报。" },
  review: { title: "优化审批与导出", sub: "候选预检、双人审批、沙箱受控执行、前后窗口效果观测与平台批量格式导出。" },
  accounts: { title: "已连广告户", sub: "按平台核对账户、时区、数据新鲜度、缺失自然日与独立策略目标。" },
  connections: { title: "平台授权连接", sub: "OAuth 范围、只读模式与刷新状态；写入只在审批后走受控通道。" },
  funding: { title: "企业预付美金户", sub: "预付余额、充值流水与跨渠道消耗抵扣。" },
  connectors: { title: "AI 连接器", sub: "把广告账户安全连接到 Claude、ChatGPT、Codex 与 Cursor。" },
  billing: { title: "套餐与账单", sub: "按租户计量用量，超出方案限制前先提示。" },
  settings: { title: "工作区设置", sub: "时区、币种、归因窗口、全局巡检阈值、账户策略目标与双人审批。" },
};
const TABS = [
  ["inspection", "今日巡检"], ["terms", "搜索词否词"], ["products", "商品表现"],
  ["creatives", "素材分析"], ["drafts", "批量创编"], ["handbook", "AI 提示词与手册"], ["reports", "周报与告警"],
];
const TOOLS = [
  ["decision_context", "统一决策上下文", "read"],
  ["customer_metric_summary", "客户级指标聚合", "read"],
  ["optimizer_daily_brief", "每日优化简报", "read"],
  ["optimizer_weekly_plan", "周度优化计划", "read"],
  ["search_terms_ngram", "搜索词 N-gram 浪费聚合", "read"],
  ["benchmark_compare", "行业基准对比", "read"],
  ["candidate_search", "查找优化候选", "read"],
  ["data_freshness_check", "数据新鲜度检查", "read"],
  ["controlled_draft", "生成受控草稿", "write"],
  ["candidate_preflight", "候选预检", "write"],
  ["controlled_action_approve", "批准变更", "write"],
  ["controlled_action_execute", "执行变更", "write"],
  ["controlled_action_observe", "执行后观察", "write"],
  ["business_context", "账户策略与业务上下文", "admin"],
  ["workbench_context", "工作台概览", "read"],
  ["market_signal_snapshot", "市场信号快照", "read"],
];

const ACTOR = "林夏";
const ACTION_LABELS = {
  add_negative: "新增否词",
  pause_entity: "暂停投放",
  scale_budget: "预算扩量",
  rotate_creative: "轮换素材",
  fix_setting: "配置与开关修复",
  fix_landing: "落地页修复",
  review_structure: "结构复核",
};
const actionLabel = code => ACTION_LABELS[code] ?? code;
let pendingConfirm = null;
const loaded = { metrics: false, dims: {}, ngrams: false, brief: false, candidates: false, drafts: false, audit: false };

const state = {
  boot: null,
  metrics: null,
  health: null,
  ngrams: null,
  brief: null,
  candidates: [],
  drafts: [],
  audit: [],
  dims: { terms: [], products: [], creatives: [] },
  page: "workbench",
  tab: "inspection",
  termsView: "rows",
  ngramMax: 3,
  ngramLag: 0,
  dimQuery: "",
  briefKind: "week",
  briefAnchor: "",
  strategyAccount: "",
  filters: { days: 14, platform: "all", account: "all", start: "", end: "" },
  lastMcpResult: null,
  lastImportResult: null,
  busy: false,
};

let lastModalTrigger = null;

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", "X-Actor": encodeURIComponent(ACTOR), ...(options.headers || {}) },
  });
  const type = res.headers.get("content-type") || "";
  const body = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok && !(body && body.needsSecondApprover)) throw new Error(body?.error || body?.message || "请求失败。");
  return body;
}

let toastTimer;
function toast(message, error = false) {
  const node = $("#toast");
  node.textContent = message;
  node.className = error ? "toast error" : "toast";
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4500);
}

function openModal(title, sub, bodyHtml, footHtml, trigger = document.activeElement) {
  lastModalTrigger = trigger;
  const root = $("#modal");
  root.setAttribute("aria-label", title);
  root.innerHTML = `<h2>${h(title)}</h2><p class="sub">${h(sub)}</p>${bodyHtml}
    <div class="modal-actions">${footHtml}</div>`;
  if (!root.open) root.showModal();
  root.querySelector("input,select,textarea,button")?.focus();
}

function closeModal() {
  const root = $("#modal");
  if (!root.open) return;
  root.close();
  root.innerHTML = "";
  pendingConfirm = null;
  if (lastModalTrigger?.isConnected) lastModalTrigger.focus();
}

function confirmAction(title, sub, confirmLabel, fn, trigger) {
  pendingConfirm = fn;
  openModal(
    title,
    sub,
    "",
    `<button class="btn" type="button" data-act="close-modal">取消</button>
     <button class="btn danger" type="button" data-act="run-confirm">${h(confirmLabel)}</button>`,
    trigger,
  );
}

function setDrawer(open) {
  $("#rail").classList.toggle("open", open);
  $("#menu").setAttribute("aria-expanded", String(open));
  if (open) $("#rail nav a")?.focus();
}

function navCounts() {
  return { review: (state.boot?.counts.candidates ?? 0) + (state.boot?.counts.drafts ?? 0) };
}

function renderNav() {
  const counts = navCounts();
  $("#nav").innerHTML = NAV.map(sec => `
    <div class="nav-group">${h(sec.group)}</div>
    ${sec.items.map(item => {
      const badge = counts[item.id] ? `<span class="nav-count">${counts[item.id]}</span>` : "";
      const cur = state.page === item.id ? ' aria-current="page"' : "";
      return `<a class="nav-link" href="#/${item.id}"${cur}>${icon(item.icon)}<span>${h(item.label)}</span>${badge}</a>`;
    }).join("")}`).join("");
  const ws = state.boot?.workspace;
  if (ws) {
    $("#ws-name").textContent = ws.name;
    $("#ws-tag").textContent = ws.tagline;
    $("#ws-plan").textContent = ws.plan === "free" ? "Free" : ws.plan;
  }
}

function renderChrome() {
  const page = PAGES[state.page];
  $("#crumb").innerHTML = `<span>工作区</span><span aria-hidden="true">/</span><b>${h(page.title)}</b>`;
  const healthy = state.boot?.health.summary;
  const triggered = state.boot?.counts.triggeredAlerts ?? 0;
  $("#topbar-right").innerHTML = `
    <span class="bench"><span class="dot"></span>本地沙箱 · ${h(state.boot?.workspace.timezone ?? "")} · 当前成员：<b>${h(ACTOR)}</b></span>
    ${triggered ? `<a class="chip bad" href="#/workbench/reports">${triggered} 条指标告警触发</a>` : ""}
    ${healthy ? `<span class="chip ${healthy.high ? "warn" : "ok"}">${healthy.high} 项开关高风险</span>` : ""}`;
  $("#rail-foot").innerHTML = state.boot
    ? `<div>数据口径 <b>${h(state.boot.workspace.currency)}</b> · 归因 <b>${h(state.boot.workspace.attribution_window)}</b></div>
       <div>账户 ${state.boot.accounts.length} · 连接 ${state.boot.connections.filter(c => c.status === "connected").length}</div>`
    : "";
}

function applyRoute(hash) {
  const raw = (hash || "#/workbench").replace(/^#\/?/, "");
  const [pageId, tabId] = raw.split("/");
  state.page = PAGES[pageId] ? pageId : "workbench";
  if (tabId && TABS.some(([id]) => id === tabId)) state.tab = tabId;
}

async function loadBootstrap() {
  if (!state.boot) state.boot = await api("/api/bootstrap");
  state.health = state.boot.health;
  if (!state.briefAnchor && state.boot.anchor) state.briefAnchor = state.boot.anchor;
  if (!state.strategyAccount && state.boot.accounts.length) state.strategyAccount = state.boot.accounts[0].id;
}

async function loadMetrics() {
  const params = { days: state.filters.days, platform: state.filters.platform, account: state.filters.account };
  if (state.filters.start && state.filters.end) { params.start = state.filters.start; params.end = state.filters.end; }
  state.metrics = await api("/api/metrics?" + new URLSearchParams(params));
  loaded.metrics = true;
}

async function loadDims(kind, force = false) {
  if (loaded.dims[kind] && !force) return;
  const q = new URLSearchParams({ kind, platform: state.filters.platform, account: state.filters.account });
  state.dims[kind] = await api("/api/dimensions?" + q);
  loaded.dims[kind] = true;
}

async function loadNgrams(force = false) {
  if (loaded.ngrams && !force) return;
  const q = new URLSearchParams({
    platform: state.filters.platform,
    account: state.filters.account,
    max_n: state.ngramMax,
    lag_days: state.ngramLag,
  });
  state.ngrams = await api("/api/ngrams?" + q);
  loaded.ngrams = true;
}

async function loadBrief(force = false) {
  if (loaded.brief && !force) return;
  const q = new URLSearchParams({
    kind: state.briefKind,
    anchor: state.briefAnchor || state.boot?.anchor || "2026-12-01",
    platform: state.filters.platform,
    account: state.filters.account,
  });
  state.brief = await api("/api/brief?" + q);
  loaded.brief = true;
}

async function loadCandidates(force = false) {
  if (loaded.candidates && !force) return;
  state.candidates = await api("/api/candidates");
  loaded.candidates = true;
}

async function loadDrafts(force = false) {
  if (loaded.drafts && !force) return;
  state.drafts = await api("/api/drafts");
  loaded.drafts = true;
}

async function loadAudit(force = false) {
  if (loaded.audit && !force) return;
  state.audit = await api("/api/audit");
  loaded.audit = true;
}

function invalidate() {
  loaded.metrics = false; loaded.ngrams = false; loaded.brief = false;
  loaded.candidates = false; loaded.drafts = false; loaded.audit = false;
  loaded.dims = {}; state.boot = null;
}

function filterBar() {
  const boot = state.boot;
  const m = state.metrics;
  const platforms = [...new Set(boot.accounts.map(a => a.platform))];
  const accounts = boot.accounts.filter(a => state.filters.platform === "all" || a.platform === state.filters.platform);
  const goals = m?.goals ?? boot.settings.targets;
  const hasCustom = Boolean(state.filters.start && state.filters.end);
  return `<section class="filters" aria-label="全局数据筛选">
    <div class="field"><label for="f-channel">渠道</label>
      <select id="f-channel" data-act="filter" data-key="platform">
        <option value="all">全部渠道</option>
        ${platforms.map(p => `<option value="${p}"${state.filters.platform === p ? " selected" : ""}>${h(boot.platformMeta[p]?.label ?? p)}</option>`).join("")}
      </select></div>
    <div class="field grow"><label for="f-account">账户</label>
      <select id="f-account" data-act="filter" data-key="account">
        <option value="all">全部账户</option>
        ${accounts.map(a => `<option value="${h(a.id)}"${state.filters.account === a.id ? " selected" : ""}>${h(a.name)}</option>`).join("")}
      </select></div>
    <div class="field"><label for="f-days">周期</label>
      <select id="f-days" data-act="filter" data-key="days">
        ${[7, 14, 30, 90].map(d => `<option value="${d}"${!hasCustom && Number(state.filters.days) === d ? " selected" : ""}>近 ${d} 天</option>`).join("")}
        ${hasCustom ? `<option value="custom" selected>自定义区间</option>` : ""}
      </select></div>
    <div class="goal">目标 <b>ROAS ≥ ${goals.roas}× · CPA ≤ $${goals.cpa}${goals.margin ? ` · 毛利率 ${goals.margin}%` : ""}</b></div>
    <details class="full-basis"${hasCustom ? " open" : ""}>
      <summary>${hasCustom ? `自定义日期（${h(state.filters.start)} 至 ${h(state.filters.end)}）` : "按起止日期筛选"}</summary>
      <form class="toolbar" data-form="date-range">
        <div class="field"><label for="f-start">开始日期</label><input id="f-start" name="start" type="date" required value="${h(state.filters.start || m?.start || "")}"></div>
        <div class="field"><label for="f-end">结束日期</label><input id="f-end" name="end" type="date" required value="${h(state.filters.end || m?.end || "")}"></div>
        <button class="btn primary" type="submit">应用区间</button>
        ${hasCustom ? `<button class="btn" type="button" data-act="clear-dates">恢复预设天数</button>` : ""}
      </form>
    </details>
  </section>`;
}

function statGrid(m) {
  const cur = m.current, prev = m.previous;
  const delta = (a, b) => (m.complete && a !== null && b && b > 0 ? ((a - b) / b) * 100 : null);
  const spendDelta = m.complete ? pct(delta(cur.spend, prev.spend)) : "缺日未算环比";
  return `<div class="stats">
    <div class="stat"><span>广告花费</span><strong>${money(cur.spend)}</strong><small>前期 ${money(prev.spend)} · ${spendDelta}</small></div>
    <div class="stat"><span>归因转化价值</span><strong>${money(cur.value)}</strong><small>前期 ${money(prev.value)} · 平台归因口径</small></div>
    <div class="stat"><span>平台归因转化</span><strong>${plain(cur.conversions)}</strong><small>覆盖 ${m.coverage.accountDays}/${m.coverage.expectedAccountDays} 账户日</small></div>
    <div class="stat"><span>归因 ROAS</span><strong>${ratio(cur.roas)}</strong><small>目标 ${m.goals.roas}× · ${cur.roas === null ? "待核对" : cur.roasOk ? "达成" : "未达成"}</small></div>
  </div>`;
}

function tabsBar() {
  return `<div class="tabs" role="tablist" aria-label="优化师工作台视图">
    ${TABS.map(([id, label]) => `<button class="tab" type="button" role="tab" data-act="tab" data-tab="${id}" tabindex="${state.tab === id ? "0" : "-1"}" aria-selected="${state.tab === id}" aria-controls="tab-panel">${h(label)}</button>`).join("")}
  </div>`;
}

function pageHead(page, actions = "") {
  return `<div class="page-head">
    <div><h1>${h(page.title)}</h1><p class="sub">${h(page.sub)}</p></div>
    <div class="page-actions">${actions}</div>
  </div>`;
}

function budgetCard() {
  const budgets = state.boot.budgets ?? [];
  const accountOptions = `<option value="all">全部已连账户合计</option>` + state.boot.accounts.map(a => `<option value="${h(a.id)}">${h(a.name)}</option>`).join("");
  const chipCls = s => s === "on-track" ? "ok" : s === "over" ? "bad" : s === "partial" ? "warn" : "";
  return `<div class="card">
    <div class="card-head"><div><h2>预算计划与消耗进度</h2><p>对比计划周期应耗进度；存在缺失自然日时不外推预计期末总额。</p></div></div>
    ${budgets.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="预算消耗进度表"><table>
      <thead><tr><th>账户范围</th><th>预算周期</th><th class="num">预算总额</th><th class="num">已过天数</th><th class="num">已观察花费</th><th class="num">进度比</th><th class="num">预计期末</th><th class="num">剩余日均</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${budgets.map(b => `<tr>
        <td class="wrap"><b>${h(b.account_name)}</b></td>
        <td class="tabular-inline">${h(b.start_date)} 至 ${h(b.end_date)}</td>
        <td class="num">${money(b.amount)}</td>
        <td class="num">${b.elapsed}/${b.totalDays} 天</td>
        <td class="num">${money(b.spent)}</td>
        <td class="num">${b.pace !== null ? plain(b.pace * 100) + "%" : "-"}</td>
        <td class="num">${money(b.projected)}</td>
        <td class="num">${money(b.remainingDaily)}</td>
        <td><span class="chip ${chipCls(b.status)}">${h(b.label)}</span></td>
        <td><button class="btn danger" type="button" data-act="budget-del" data-id="${h(b.id)}">删除</button></td>
      </tr>`).join("")}</tbody>
    </table></div>` : `<p class="note">暂无周期预算计划。</p>`}
    <details><summary>新增预算计划</summary>
      <form class="grid four" data-form="budget">
        <div class="field"><label for="b-acc">预算账户</label><select id="b-acc" name="account_id">${accountOptions}</select></div>
        <div class="field"><label for="b-amt">预算总额 (USD)</label><input id="b-amt" name="amount" type="number" min="1" step="any" required placeholder="例如 6000"></div>
        <div class="field"><label for="b-start">开始日期</label><input id="b-start" name="start_date" type="date" required value="${h(state.metrics?.start || "2026-11-02")}"></div>
        <div class="field"><label for="b-end">结束日期</label><input id="b-end" name="end_date" type="date" required value="${h(state.metrics?.end || state.boot.anchor)}"></div>
        <div class="row-actions span-all"><button class="btn primary" type="submit">保存预算计划</button></div>
      </form>
    </details>
  </div>`;
}

function overviewPage() {
  const m = state.metrics;
  const boot = state.boot;
  const byAccount = m.byAccount ?? [];
  const nameOf = id => boot.accounts.find(a => a.id === id)?.name ?? id;
  const fresh = new Map(boot.freshness.map(f => [f.account_id, f]));
  return `${pageHead(PAGES.overview, `
      <button class="btn" type="button" data-act="open-demo">查看演示账户</button>
      <button class="btn primary" type="button" data-act="goto-workbench">${icon("sliders")}进入工作台</button>`)}
    ${filterBar()}
    ${statGrid(m)}
    <div class="grid two" style="margin-top:16px">
      <div class="card">
        <div class="card-head"><div><h2>账户表现</h2><p>逐账户保留来源时区与币种，未覆盖的日期不补零。</p></div>
          <span class="chip ${m.coverage.complete ? "ok" : "warn"}">账户日覆盖 ${m.coverage.accountDays}/${m.coverage.expectedAccountDays}</span></div>
        <div class="table-wrap" tabindex="0" role="region" aria-label="账户表现表"><table>
          <thead><tr><th>账户</th><th>覆盖状态</th><th class="num">花费</th><th class="num">转化价值</th><th class="num">ROAS</th><th class="num">CPA</th></tr></thead>
          <tbody>${byAccount.map(row => {
            const f = fresh.get(row.account_id);
            const full = row.observed_days === row.requested_days;
            const chip = full ? '<span class="chip ok">完整</span>' : `<span class="chip warn">${row.observed_days}/${row.requested_days} 天</span>`;
            return `<tr><td class="wrap">${h(nameOf(row.account_id))}</td><td>${chip}${f?.lag_days ? ` <small class="note">滞后 ${f.lag_days} 天</small>` : ""}</td>
              <td class="num">${money(row.spend)}</td><td class="num">${money(row.value)}</td>
              <td class="num">${ratio(row.roas)}</td><td class="num">${money(row.cpa)}</td></tr>`;
          }).join("") || '<tr><td colspan="6" class="note">当前筛选没有可用账户。</td></tr>'}</tbody>
        </table></div>
      </div>
      <div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>目标达成</h2><p>ROAS 与 CPA 同时看，避免单指标达标掩盖结构问题。</p></div></div>
          <dl class="kv">
            <dt>ROAS</dt><dd>${ratio(m.current.roas)} / 目标 ${m.goals.roas}× ${m.current.roas === null ? '<span class="chip">未知</span>' : m.current.roasOk ? '<span class="chip ok">达成</span>' : '<span class="chip warn">未达成</span>'}</dd>
            <dt>CPA</dt><dd>${money(m.current.cpa)} / 目标 $${m.goals.cpa} ${m.current.cpa === null ? '<span class="chip">未知</span>' : m.current.cpaOk ? '<span class="chip ok">达成</span>' : '<span class="chip warn">未达成</span>'}</dd>
            <dt>观察区间</dt><dd class="tabular-inline">${h(m.start ?? "-")} 至 ${h(m.end ?? "-")}</dd>
            <dt>归因窗口</dt><dd>${h(boot.workspace.attribution_window)}</dd>
          </dl>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>下一步</h2><p>从概览进入工作台逐账户巡检或导出候选。</p></div></div>
          <div class="row-actions">
            <button class="btn primary" type="button" data-act="goto-workbench">今日巡检</button>
            <button class="btn" type="button" data-act="scan">重跑巡检</button>
            <a class="btn" href="/api/export?kind=candidates">${icon("download")}导出候选</a>
          </div>
        </div>
      </div>
    </div>
    <div style="margin-top:16px">${budgetCard()}</div>`;
}

function hiddenDefaultsCard() {
  const { summary, findings } = state.health;
  const sevChip = s => s === "high" ? '<span class="chip bad">高</span>' : s === "mid" ? '<span class="chip warn">中</span>' : '<span class="chip">低</span>';
  const stateText = { open: ["bad", "开启中"], partial: ["warn", "部分开启"], clean: ["ok", "已关闭"], unverified: ["", "未验证"] };
  return `<div class="card">
    <div class="card-head">
      <div><h2>跨渠道「暗黑默认开关」体检与 404 / 售罄联防</h2>
      <p>扫描 Google / Meta / Microsoft / TikTok / Pinterest 默认扩量与自动应用开关；只读判定，修复走审批草稿。</p></div>
      <div class="page-actions">
        <button class="btn" type="button" data-act="health-scan">${icon("refresh")}扫描 12 项</button>
        <button class="btn primary" type="button" data-act="health-drafts">生成修复草稿</button>
      </div>
    </div>
    <div class="stats">
      <div class="stat"><span>体检项</span><strong>${summary.total}</strong><small>跨 5 个平台</small></div>
      <div class="stat"><span>开启中</span><strong>${summary.open}</strong><small>含部分开启</small></div>
      <div class="stat"><span>高风险</span><strong>${summary.high}</strong><small>建议优先处理</small></div>
      <div class="stat"><span>风险敞口</span><strong>${money(summary.exposure)}</strong><small>按日预算估算 / 日</small></div>
    </div>
    <div class="table-wrap" tabindex="0" role="region" aria-label="默认开关体检表" style="margin-top:14px"><table>
      <thead><tr><th>平台</th><th>开关</th><th>状态</th><th>级别</th><th class="num">敞口/日</th><th>建议动作</th></tr></thead>
      <tbody>${findings.map(f => {
        const [cls, text] = stateText[f.state];
        return `<tr><td>${h(state.boot.platformMeta[f.platform]?.short ?? f.platform)}</td>
          <td class="wrap"><b>${h(f.name)}</b><div class="note">${h(f.detail)}</div></td>
          <td><span class="chip ${cls}">${text}</span></td>
          <td>${sevChip(f.severity)}</td>
          <td class="num">${f.state === "unverified" ? "-" : money(f.exposure)}</td>
          <td class="wrap note">${h(f.remediation)}</td></tr>`;
      }).join("")}</tbody>
    </table></div>
    <p class="note" style="margin-top:10px">${summary.unverified} 项因连接不可读保持未验证，不计入敞口；扫描结果不触发任何平台写入。</p>
  </div>`;
}

function strategyCard(compact = false) {
  const accs = state.boot.accounts;
  if (!accs.length) return "";
  if (!accs.some(a => a.id === state.strategyAccount)) state.strategyAccount = accs[0].id;
  const saved = state.boot.strategies ?? [];
  const active = saved.find(s => s.account_id === state.strategyAccount) ?? {};
  const formHtml = `<form class="stack" data-form="strategy">
    <div class="field"><label for="st-acc">选择账户</label>
      <select id="st-acc" name="account_id" data-act="strategy-account">${accs.map(a => `<option value="${h(a.id)}"${a.id === state.strategyAccount ? " selected" : ""}>${h(a.name)}</option>`).join("")}</select></div>
    <div class="grid three">
      <div class="field"><label for="st-cpa">目标 CPA ($)</label><input id="st-cpa" name="targetCpa" type="number" step="any" min="0.1" placeholder="全局默认" value="${active.target_cpa ?? ""}"></div>
      <div class="field"><label for="st-roas">目标 ROAS (×)</label><input id="st-roas" name="targetRoas" type="number" step="any" min="0.1" placeholder="全局默认" value="${active.target_roas ?? ""}"></div>
      <div class="field"><label for="st-margin">毛利率 (%)</label><input id="st-margin" name="margin" type="number" step="any" min="1" max="100" placeholder="未设" value="${active.margin ?? ""}"></div>
    </div>
    <div class="row-actions">
      <button class="btn primary" type="submit">保存账户目标</button>
      ${active.account_id ? `<button class="btn" type="button" data-act="strategy-clear" data-id="${h(active.account_id)}">恢复全局阈值</button>` : ""}
    </div>
  </form>`;
  return `<div class="card">
    <div class="card-head"><div><h2>账户策略目标与盈亏线</h2><p>按账户覆盖全局 CPA / ROAS 阈值，并根据毛利率计算盈亏平衡 ROAS。</p></div></div>
    ${saved.length ? `<div class="list">${saved.map(s => `<div class="item"><div class="item-main">
      <div class="t">${h(s.account_name)}</div>
      <div class="d">CPA ${s.target_cpa ? money(s.target_cpa) : "默认"} · ROAS ${s.target_roas ? s.target_roas + "×" : "默认"}${s.break_even_roas ? ` · 毛利 ${s.margin}%（盈亏平衡 ${s.break_even_roas}×）` : ""}</div>
    </div></div>`).join("")}</div>` : `<p class="note">暂未单独设定账户目标，全部沿用工作区全局阈值。</p>`}
    ${compact ? `<details id="strategy-fold"><summary>按账户编辑策略目标</summary>${formHtml}</details>` : `<div style="margin-top:12px">${formHtml}</div>`}
  </div>`;
}

function inspectionPanel() {
  const cands = state.candidates.filter(c => c.status === "open").slice(0, 6);
  const fresh = state.boot.freshness;
  const lagging = fresh.filter(f => f.state !== "ready");
  const triggered = (state.boot.alerts ?? []).filter(a => a.state === "triggered");
  return `<div class="stack">
    ${triggered.length ? `<div class="notice warn">${icon("alert")} <span>当前有 <b>${triggered.length}</b> 条自定义指标告警规则处于触发状态。</span><a href="#/workbench/reports">查看告警详情</a></div>` : ""}
    <div class="grid two">
      <div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>今日重点优化建议</h2><p>结合账户策略目标、盈亏平衡线、库存与落地页状态生成；确认后进入双人审批队列。</p></div>
            <a class="btn" href="#/review">前往审批台</a></div>
          ${cands.length ? `<div class="list">${cands.map(c => `
            <div class="item">
              <div class="item-main">
                <div class="t"><span class="sev ${c.severity}"></span> ${h(c.title)}</div>
                <div class="d">${h(c.evidence)}</div>
                <div class="row-actions">
                  <button class="btn primary" type="button" data-act="draft-from" data-id="${h(c.id)}">生成草稿</button>
                  <button class="btn" type="button" data-act="preflight" data-id="${h(c.id)}">预检</button>
                  <span class="chip">${h(c.metric_label)} ${c.metric_unit === "x" ? ratio(c.metric_value) : money(c.metric_value)}</span>
                  <span class="chip">${h(c.account_name)}</span>
                </div>
              </div>
            </div>`).join("")}</div>` : `<div class="empty">
              <h3>巡检已覆盖选定账户，暂无待处理候选</h3>
              <p>候选只包含可核实的异常：零转化高花费、低于盈亏平衡 ROAS、库存为零、落地页 404 与素材疲劳。</p>
              <div class="row"><button class="btn primary" type="button" data-act="scan">重新巡检</button><button class="btn" type="button" data-act="open-settings">调整全局阈值</button></div>
            </div>`}
        </div>
        ${hiddenDefaultsCard()}
      </div>
      <div class="stack">
        ${strategyCard(true)}
        <div class="card">
          <div class="card-head"><div><h2>数据新鲜度</h2><p>缺一天不等于花费为零，缺行保持缺失。</p></div>
            <a class="btn" href="#/accounts">全部账户</a></div>
          <div class="list">${fresh.map(f => `
            <div class="item"><div class="item-main">
              <div class="t">${h(state.boot.platformMeta[f.platform]?.short ?? f.platform)} · ${h(f.external_id ?? f.account_id)}</div>
              <div class="d">末日 ${h(f.last_date ?? "无")} · 覆盖 ${f.days} 天 · ${h(f.timezone)}${f.missing_dates?.length ? ` · 缺 ${h(f.missing_dates.slice(0, 2).join("、"))}${f.missing_dates.length > 2 ? ` 等 ${f.missing_dates.length} 天` : ""}` : ""}</div>
            </div><div class="item-side">${f.state === "ready" ? '<span class="chip ok">完整</span>' : f.state === "partial" ? `<span class="chip warn">${h(f.label)}</span>` : '<span class="chip bad">无日报</span>'}</div></div>`).join("")}</div>
          ${lagging.length ? `<p class="note" style="margin-top:10px">${lagging.length} 个账户存在缺口，合并跨期涨跌幅自动留空，不按比例估算。</p>` : ""}
        </div>
        <div class="card">
          <div class="card-head"><div><h2>工作区全局阈值</h2><p>未单独配置账户策略目标时采用以下默认值。</p></div>
            <div class="page-actions"><button class="btn" type="button" data-act="open-settings">修改</button></div></div>
          <dl class="kv">
            <dt>零转化最低花费</dt><dd>${money(state.boot.settings.rules.zeroConversionSpend)}</dd>
            <dt>高回报商品最低花费</dt><dd>${money(state.boot.settings.rules.productSpend)}</dd>
            <dt>高回报商品最低 ROAS</dt><dd>${state.boot.settings.rules.productRoas}×</dd>
            <dt>素材 CPA 最小涨幅</dt><dd>${state.boot.settings.rules.creativeIncrease}%</dd>
            <dt>双人审批护栏</dt><dd>${state.boot.settings.guardrails.requireDualApproval ? "已开启" : "关闭"}</dd>
          </dl>
        </div>
      </div>
    </div>
  </div>`;
}

function workbenchPage() {
  const isDefault = state.boot.workspace.default_page === "workbench";
  const actions = `
    <button class="btn" type="button" aria-pressed="${isDefault}" data-act="default-home">${isDefault ? "已设为默认首页" : "设为默认首页"}</button>
    <button class="btn" type="button" data-act="open-demo">演示账户</button>
    <button class="btn primary" type="button" data-act="scan">${icon("refresh")}运行巡检</button>`;
  return `${pageHead(PAGES.workbench, actions)}
    ${filterBar()}
    ${statGrid(state.metrics)}
    ${tabsBar()}
    <div id="tab-panel" role="tabpanel">${tabPanel()}</div>`;
}

function tabPanel() {
  if (state.tab === "inspection") return inspectionPanel();
  if (["terms", "products", "creatives"].includes(state.tab)) return dimPanel(state.tab);
  if (state.tab === "drafts") return draftsPanel();
  if (state.tab === "handbook") return handbookPanel();
  return reportsPanel();
}

function dimPanel(kind) {
  const isTerms = kind === "terms";
  const qText = state.dimQuery.trim().toLowerCase();
  const title = { terms: "搜索词否词与 N-gram 聚合", products: "商品表现", creatives: "素材分析" }[kind];
  const note = {
    terms: "支持逐条搜索词核查或按 1-3 词词根聚合长尾浪费，考虑转化延迟后生成受控否词草稿。",
    products: "对照商品花费、ROAS、盈亏平衡线与库存；库存为零或 404 落地页优先暂停。",
    creatives: "比较素材花费、转化与 CPA，定位零转化与疲劳素材。",
  }[kind];

  const modeSwitch = isTerms ? `
    <button class="btn" type="button" aria-pressed="${state.termsView === "rows"}" data-act="terms-view" data-id="rows">逐条搜索词</button>
    <button class="btn" type="button" aria-pressed="${state.termsView === "ngram"}" data-act="terms-view" data-id="ngram">N-gram 词根聚合</button>` : "";

  if (isTerms && state.termsView === "ngram") {
    const ng = state.ngrams ?? { items: [], targetCpa: 25, targetSource: "默认阈值", anchor: "" };
    const filtered = ng.items.filter(item => !qText || item.gram.includes(qText));
    return `<div class="card">
      <div class="card-head"><div><h2>${h(title)}</h2><p>${h(note)}</p></div>
        <div class="page-actions">${modeSwitch}</div></div>
      <div class="toolbar">
        <div class="field"><label for="dim-q">筛选词根</label><input id="dim-q" type="search" value="${h(state.dimQuery)}" placeholder="输入词根关键词" data-dim-query></div>
        <div class="field"><label for="ng-max">词数上限</label>
          <select id="ng-max" data-act="ngram-opt" data-key="ngramMax">
            <option value="1"${state.ngramMax === 1 ? " selected" : ""}>仅 1 词</option>
            <option value="2"${state.ngramMax === 2 ? " selected" : ""}>1 至 2 词</option>
            <option value="3"${state.ngramMax === 3 ? " selected" : ""}>1 至 3 词</option>
          </select></div>
        <div class="field"><label for="ng-lag">转化延迟剔除</label>
          <select id="ng-lag" data-act="ngram-opt" data-key="ngramLag">
            <option value="0"${state.ngramLag === 0 ? " selected" : ""}>0 天（不剔除）</option>
            <option value="1"${state.ngramLag === 1 ? " selected" : ""}>近 1 天</option>
            <option value="2"${state.ngramLag === 2 ? " selected" : ""}>近 2 天</option>
            <option value="3"${state.ngramLag === 3 ? " selected" : ""}>近 3 天</option>
          </select></div>
      </div>
      <p class="note" style="margin-bottom:10px">当前按 <b>${h(ng.targetSource)}（${money(ng.targetCpa)}）</b> 聚合评估${ng.lagDays ? `，已剔除基准日 ${h(ng.anchor)} 前 ${ng.lagDays} 天内尚未完成归因的搜索词记录` : ""}。</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="N-gram 词根浪费聚合表"><table>
        <thead><tr><th>词根片段</th><th class="num">词数</th><th class="num">涵盖词条</th><th>代表账户</th><th class="num">汇总花费</th><th class="num">汇总转化</th><th class="num">CPA</th><th>判定</th><th>操作</th></tr></thead>
        <tbody>${filtered.map(item => `<tr>
          <td><b>${h(item.gram)}</b></td>
          <td class="num">${item.n}</td>
          <td class="num">${item.terms}</td>
          <td class="wrap note">${h(item.account_name)}</td>
          <td class="num">${money(item.spend)}</td>
          <td class="num">${plain(item.conversions)}</td>
          <td class="num">${money(item.cpa)}</td>
          <td>${item.reason ? `<span class="chip ${item.waste ? "bad" : "warn"}">${h(item.reason)}</span>` : '<span class="chip ok">正常</span>'}</td>
          <td><button class="btn" type="button" data-act="draft-ngram" data-gram="${h(item.gram)}" data-account="${h(item.account_id)}" data-spend="${item.spend ?? 0}" data-terms="${item.terms}">建词组否词草稿</button></td>
        </tr>`).join("") || '<tr><td colspan="9" class="note">当前筛选范围暂无匹配的搜索词词根。</td></tr>'}</tbody>
      </table></div>
    </div>`;
  }

  const rows = (state.dims[kind] ?? []).filter(r => !qText || r.name.toLowerCase().includes(qText) || r.campaign.toLowerCase().includes(qText));
  return `<div class="card">
    <div class="card-head"><div><h2>${h(title)}</h2><p>${h(note)}</p></div>
      <div class="page-actions">
        ${modeSwitch}
        <button class="btn" type="button" data-act="reload-dims" data-kind="${kind}">${icon("refresh")}刷新</button>
        <a class="btn" href="/api/export?kind=candidates">${icon("download")}导出候选</a>
      </div></div>
    <div class="toolbar">
      <div class="field"><label for="dim-q">搜索${isTerms ? "搜索词" : "名称或系列"}</label><input id="dim-q" type="search" value="${h(state.dimQuery)}" placeholder="输入关键词过滤" data-dim-query></div>
    </div>
    <div class="table-wrap" tabindex="0" role="region" aria-label="${h(title)}表"><table>
      <thead><tr><th>${isTerms ? "搜索词" : "名称"}</th><th>系列 / 组</th><th>账户</th><th class="num">花费</th><th class="num">转化</th><th class="num">${kind === "creatives" ? "CPA" : "ROAS"}</th><th>标记</th><th>操作</th></tr></thead>
      <tbody>${rows.map(r => `
        <tr>
          <td class="wrap"><b>${h(r.name)}</b>${r.row_date ? `<div class="note tabular-inline">${h(r.row_date)}</div>` : ""}</td>
          <td class="wrap note">${h(r.campaign)}</td>
          <td class="wrap note">${h(r.account_name)}</td>
          <td class="num">${money(r.spend)}</td>
          <td class="num">${plain(r.conversions)}</td>
          <td class="num">${kind === "creatives" ? money(r.cpa) : ratio(r.roas)}</td>
          <td>${r.flags.length ? r.flags.map(f => `<span class="chip ${f.includes("高回报") ? "blue" : "warn"}">${h(f)}</span>`).join(" ") : '<span class="chip ok">正常</span>'}</td>
          <td><button class="btn" type="button" data-act="draft-row" data-id="${h(r.id)}" data-kind="${kind}">${isTerms ? "建否词草稿" : "建草稿"}</button></td>
        </tr>`).join("") || `<tr><td colspan="8" class="note">当前筛选下没有${h(title)}数据。</td></tr>`}</tbody>
    </table></div>
  </div>`;
}

function draftsPanel() {
  const pending = state.drafts;
  return `<div class="grid two">
    <div class="card">
      <div class="card-head"><div><h2>批量创编受控草稿</h2><p>支持按优化动作模板或产品列表批量生成草稿，逐条自动执行 5 项预检后进入审批。</p></div></div>
      <form class="stack" data-form="bulk">
        <div class="field"><label for="bulk-account">目标账户</label>
          <select id="bulk-account" name="account">${state.boot.accounts.map(a => `<option value="${h(a.id)}">${h(a.name)}</option>`).join("")}</select></div>
        <div class="field"><label for="bulk-template">创编模板</label>
          <select id="bulk-template" name="template">
            <option value="negative">否词提交（EXACT，已确认非品牌变体）</option>
            <option value="copy">产品卖点文案批量创编（一行一个产品）</option>
            <option value="pause">暂停零转化实体</option>
            <option value="budget">预算上调 20%（受护栏上限约束）</option>
            <option value="landing">落地页恢复 200 后放开</option>
          </select></div>
        <div class="field"><label for="bulk-items">条目清单（每行一条，留空则按数量生成）</label>
          <textarea id="bulk-items" name="items" placeholder="每行一个否词或产品名，例如：&#10;free camping checklist pdf&#10;cheap festival tent"></textarea></div>
        <div class="field"><label for="bulk-count">默认数量（未填清单时生效）</label>
          <input id="bulk-count" name="count" type="number" min="1" max="10" value="2"></div>
        <div class="field"><label for="bulk-reason">复核理由 / 核心卖点</label>
          <textarea id="bulk-reason" name="reason">按近 14 天账户指标与策略目标复核生成，阈值遵循当前工作区护栏。</textarea></div>
        <div class="row-actions"><button class="btn primary" type="submit">批量生成草稿</button></div>
      </form>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>最近草稿队列</h2><p>共 ${pending.length} 条记录，含预检结果与审批流状态。</p></div>
        <div class="page-actions"><a class="btn" href="#/review">前往审批台</a><a class="btn" href="/api/export?kind=review">${icon("download")}导出记录</a></div></div>
      <div class="list">${pending.slice(0, 7).map(d => `
        <div class="item"><div class="item-main">
          <div class="t">${h(d.summary)}</div>
          <div class="d">${h(actionLabel(d.action_type))} · ${h(d.account_name)} · 预检 ${d.preflight?.ok ? '<span class="chip ok">通过</span>' : '<span class="chip warn">阻断</span>'}</div>
        </div><div class="item-side"><span class="chip ${d.status === "pending" ? "warn" : d.status === "rejected" ? "bad" : "ok"}">${h(statusText(d.status))}</span></div></div>`).join("") || '<p class="note">还没有草稿。可从左侧创编或巡检候选生成。</p>'}</div>
    </div>
  </div>`;
}

function statusText(s) {
  return { pending: "待审批", approved: "已批准", rejected: "已退回", executed: "已执行", observed: "已观察" }[s] ?? s;
}

function handbookPanel() {
  const prompts = [
    ["首次只读核对", "只读取我已选择且获准的这个账户，使用约定的已结束日期，设置 source_policy=warehouse_only。先给来源账户时区、币种及覆盖/缺失日期，再列可用指标。不调用广告 API、不建定时任务、不改广告、不补缺失值。"],
    ["核对 ROAS 口径", "列花费、主要转化价值、ROAS 定义、源字段、归因及覆盖；不拿全部转化价值替换。平台 ROAS 与店铺收入、利润、因果增量分开。解释同范围官方导出的差异，不改广告。"],
    ["周度基线交接", "从原保存任务，使用 warehouse_only 比较约定已结束期间与等口径基线。列当前值、基线值、双方覆盖、有意义的变化及缺口。不补日期，不在零或未知基线上算百分比。"],
  ];
  return `<div class="grid two">
    <div class="card">
      <div class="card-head"><div><h2>只读复盘提示词</h2><p>一键复制到 Codex / Claude / Cursor，严格先核覆盖再谈建议。</p></div></div>
      <div class="stack">
        ${prompts.map(([label, text], idx) => `<div>
          <div class="toolbar" style="justify-content:space-between;margin:0 0 6px"><span class="section-title" style="margin:0">${h(label)}</span><button class="btn" type="button" data-act="copy-text" data-idx="${idx}">复制提示词</button></div>
          <code class="code" id="prompt-${idx}">${h(text)}</code>
        </div>`).join("")}
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>MCP 工具清单（16）</h2><p>本地复刻完整保留接口形态与只读/受控写边界，调用记录写入审计日志。</p></div></div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="MCP工具表"><table>
        <thead><tr><th>工具标识</th><th>用途</th><th>权限分类</th></tr></thead>
        <tbody>${TOOLS.map(([name, desc, kind]) => `<tr><td><code>${h(name)}</code></td><td>${h(desc)}</td>
          <td><span class="chip ${kind === "read" ? "" : kind === "write" ? "warn" : "blue"}">${kind === "read" ? "只读" : kind === "write" ? "受控写" : "治理"}</span></td></tr>`).join("")}</tbody>
      </table></div>
      <p class="note" style="margin-top:10px">本地端点占位：<code>${h(location.origin)}/mcp</code>（不代理外部真实广告平台）。</p>
    </div>
  </div>`;
}

function alertRulesCard() {
  const alerts = state.boot.alerts ?? [];
  const accOptions = `<option value="all">全部已连账户</option>` + state.boot.accounts.map(a => `<option value="${h(a.id)}">${h(a.name)}</option>`).join("");
  const fmtVal = (m, v) => m === "roas" ? ratio(v) : m === "conversions" ? plain(v) : money(v);
  const stateMap = { triggered: ["bad", "已触发"], ok: ["ok", "正常"], unknown: ["", "覆盖不足或分母为空"] };
  return `<div class="card">
    <div class="card-head"><div><h2>自定义指标告警规则</h2><p>基于仓库已有日报自动评估；存在缺失自然日或分母为零时不误报警报。</p></div></div>
    ${alerts.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="指标告警规则表"><table>
      <thead><tr><th>监测范围</th><th>触发条件</th><th>评估窗口</th><th class="num">当前值</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${alerts.map(a => {
        const [cls, label] = stateMap[a.state];
        return `<tr>
          <td class="wrap"><b>${h(a.account_name)}</b></td>
          <td>近 ${a.days} 天 ${h(alertMetrics[a.metric])} ${h(alertComparators[a.comparator])} ${fmtVal(a.metric, a.threshold)}</td>
          <td class="tabular-inline">${h(a.window_start)} 至 ${h(a.window_end)}</td>
          <td class="num">${fmtVal(a.metric, a.current_value)}</td>
          <td><span class="chip ${cls}">${label}</span></td>
          <td><button class="btn danger" type="button" data-act="alert-del" data-id="${h(a.id)}">删除</button></td>
        </tr>`;
      }).join("")}</tbody>
    </table></div>` : `<p class="note">暂无自定义告警规则。</p>`}
    <details><summary>新增指标告警规则</summary>
      <form class="grid four" data-form="alert">
        <div class="field"><label for="al-acc">监测账户</label><select id="al-acc" name="account_id">${accOptions}</select></div>
        <div class="field"><label for="al-days">统计窗口</label><select id="al-days" name="days"><option value="1">最新单日</option><option value="7" selected>近 7 天</option><option value="14">近 14 天</option><option value="30">近 30 天</option></select></div>
        <div class="field"><label for="al-met">指标</label><select id="al-met" name="metric">${Object.entries(alertMetrics).map(([k, v]) => `<option value="${k}">${h(v)}</option>`).join("")}</select></div>
        <div class="field"><label for="al-cmp">比较与阈值</label>
          <div style="display:flex;gap:6px">
            <select name="comparator" aria-label="比较方式">${Object.entries(alertComparators).map(([k, v]) => `<option value="${k}">${h(v)}</option>`).join("")}</select>
            <input id="al-cmp" name="threshold" type="number" step="any" min="0" required placeholder="阈值">
          </div>
        </div>
        <div class="row-actions span-all"><button class="btn primary" type="submit">保存告警规则</button></div>
      </form>
    </details>
  </div>`;
}

function reportsPanel() {
  const b = state.brief;
  const reminders = state.boot.reminders;
  const qParams = new URLSearchParams({
    kind: state.briefKind,
    anchor: state.briefAnchor || state.boot.anchor,
    platform: state.filters.platform,
    account: state.filters.account,
    format: "html",
  });
  const rows = b ? [
    ["广告花费", money(b.current.spend), money(b.previous.spend), pct(b.deltas.spend)],
    ["归因转化价值", money(b.current.value), money(b.previous.value), pct(b.deltas.value)],
    ["平台归因转化", plain(b.current.conversions), plain(b.previous.conversions), pct(b.deltas.conversions)],
    ["归因 ROAS", ratio(b.current.roas), ratio(b.previous.roas), pct(b.deltas.roas)],
    ["转化成本 CPA", money(b.current.cpa), money(b.previous.cpa), pct(b.deltas.cpa)],
  ] : [];

  return `<div class="stack">
    <div class="card">
      <div class="card-head">
        <div><h2>自然周期优化简报（日 / 周 / 月）</h2><p>自动对齐最近一个完整自然日、自然周（周一至周日）或自然月；双方完整覆盖时才计算涨跌幅。</p></div>
        <div class="page-actions">
          <button class="btn" type="button" aria-pressed="${state.briefKind === "day"}" data-act="brief-kind" data-id="day">自然日</button>
          <button class="btn" type="button" aria-pressed="${state.briefKind === "week"}" data-act="brief-kind" data-id="week">自然周</button>
          <button class="btn" type="button" aria-pressed="${state.briefKind === "month"}" data-act="brief-kind" data-id="month">自然月</button>
        </div>
      </div>
      <div class="toolbar">
        <div class="field"><label for="br-anchor">简报基准日</label><input id="br-anchor" type="date" value="${h(state.briefAnchor || state.boot.anchor)}" data-act="brief-anchor"></div>
        <a class="btn primary" href="/api/brief?${qParams}&download=1">${icon("download")}下载可打印 HTML 简报</a>
        <a class="btn" href="/api/brief?${qParams}" target="_blank" rel="noopener">新窗口预览打印</a>
      </div>
      ${b ? `
        <p class="note" style="margin-bottom:10px">本期：<b class="tabular-inline">${h(b.period.start)} 至 ${h(b.period.end)}</b>（覆盖 ${b.coverage.curAccountDays}/${b.coverage.expected} 账户日） · 基线期：<b class="tabular-inline">${h(b.period.prevStart)} 至 ${h(b.period.prevEnd)}</b>（覆盖 ${b.coverage.prevAccountDays}/${b.coverage.expected} 账户日）。</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="自然周期简报表"><table>
          <thead><tr><th>指标</th><th class="num">本期</th><th class="num">基线期</th><th class="num">变化率</th></tr></thead>
          <tbody>${rows.map(([k, cur, prev, d]) => `<tr><td><b>${h(k)}</b></td><td class="num">${cur}</td><td class="num">${prev}</td><td class="num">${d}</td></tr>`).join("")}</tbody>
        </table></div>
        <div class="grid two" style="margin-top:14px">
          <div class="item"><div class="item-main"><div class="t">本期行动计划</div><div class="d">${b.plans.map(h).join("；")}</div></div></div>
          <div class="item"><div class="item-main"><div class="t">口径与风险检查</div><div class="d">${b.risks.map(h).join("；")}</div></div></div>
        </div>` : `<p class="note">正在生成简报…</p>`}
    </div>
    ${alertRulesCard()}
    <div class="card">
      <div class="card-head"><div><h2>定时巡检与报告提醒</h2><p>本地提醒计划；到期仅生成站内提示，不自动修改线上广告。</p></div></div>
      <div class="list">${reminders.map(r => `
        <div class="item"><div class="item-main">
          <div class="t">${h(r.label)}</div>
          <div class="d">下次 ${h(r.next_at.replace("T", " ").slice(0, 16))} · ${h(r.channel)} · ${r.last_fired_at ? "上次 " + h(r.last_fired_at.slice(0, 16).replace("T", " ")) : "尚未触发"}</div>
        </div><div class="item-side">
          <button class="btn" type="button" aria-pressed="${Boolean(r.enabled)}" data-act="reminder" data-id="${h(r.id)}">${r.enabled ? "已启用（点击停用）" : "已停用（点击启用）"}</button>
        </div></div>`).join("")}</div>
    </div>
  </div>`;
}

function changeLogCard() {
  const changes = state.boot.changes ?? [];
  const accOptions = state.boot.accounts.map(a => `<option value="${h(a.id)}">${h(a.name)}</option>`).join("");
  return `<div class="card">
    <div class="card-head"><div><h2>优化变更日志与前后效果观测</h2><p>沙箱写回动作会自动记入此处；也可登记后台手工变更，按生效日前后等长窗口读取真实日报对比。</p></div></div>
    ${changes.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="优化变更观测表"><table>
      <thead><tr><th>生效日期</th><th>账户</th><th>类型</th><th>变更说明</th><th>窗口覆盖</th><th class="num">花费变化</th><th class="num">ROAS 变化</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${changes.map(c => `<tr>
        <td class="tabular-inline">${h(c.effective_date)}</td>
        <td class="wrap note">${h(c.account_name)}</td>
        <td><span class="chip">${h(c.kind)}</span></td>
        <td class="wrap"><b>${h(c.description)}</b></td>
        <td class="tabular-inline">前后 ${c.window_days} 天 (${c.before_days}/${c.window_days} vs ${c.after_days}/${c.window_days})</td>
        <td class="num">${money(c.before.spend)} → ${money(c.after.spend)} (${pct(c.spend_delta_pct)})</td>
        <td class="num">${ratio(c.before.roas)} → ${ratio(c.after.roas)} (${pct(c.roas_delta_pct)})</td>
        <td><span class="chip ${c.status === "ready" ? "ok" : "warn"}">${h(c.status_label)}</span></td>
        <td><button class="btn danger" type="button" data-act="change-del" data-id="${h(c.id)}">删除</button></td>
      </tr>`).join("")}</tbody>
    </table></div>` : `<p class="note">暂无优化变更记录。</p>`}
    <details><summary>手动登记优化变更</summary>
      <form class="grid four" data-form="change">
        <div class="field"><label for="ch-acc">变更账户</label><select id="ch-acc" name="account_id">${accOptions}</select></div>
        <div class="field"><label for="ch-date">生效日期</label><input id="ch-date" name="effective_date" type="date" required value="${h(state.boot.anchor)}"></div>
        <div class="field"><label for="ch-kind">变更类型</label><select id="ch-kind" name="kind">${changeKinds.map(k => `<option value="${k}">${h(k)}</option>`).join("")}</select></div>
        <div class="field"><label for="ch-win">前后观测窗口</label><select id="ch-win" name="window_days"><option value="3">前后各 3 天</option><option value="7" selected>前后各 7 天</option><option value="14">前后各 14 天</option></select></div>
        <div class="field span-all"><label for="ch-desc">变更内容说明</label><input id="ch-desc" name="description" type="text" required maxlength="140" placeholder="例如 下调非品牌词目标 CPA 或暂停缺货商品组"></div>
        <div class="row-actions span-all"><button class="btn primary" type="submit">保存变更记录</button></div>
      </form>
    </details>
  </div>`;
}

function bulkExportCard() {
  const approvedNegs = state.drafts.filter(d => d.action_type === "add_negative" && ["approved", "executed", "observed"].includes(d.status));
  const accOptions = `<option value="all">全部已批准否词（${approvedNegs.length} 条）</option>` + state.boot.accounts.map(a => `<option value="${h(a.id)}">${h(a.name)}</option>`).join("");
  return `<div class="card">
    <div class="card-head"><div><h2>按广告平台批量上传格式导出否词</h2><p>将已通过双人审批的否词草稿导出为 Google Ads Editor CSV 或 Amazon Sponsored Products Bulksheets 2.0 格式。</p></div>
      <span class="chip ${approvedNegs.length ? "ok" : ""}">${approvedNegs.length} 条已批准否词可导出</span></div>
    <form class="grid three" data-form="bulk-export">
      <div class="field"><label for="ex-fmt">导出平台格式</label>
        <select id="ex-fmt" name="kind">
          <option value="google-negatives">Google Ads Editor CSV（Campaign negative exact/phrase）</option>
          <option value="amazon-negatives">Amazon Bulksheets 2.0（Sponsored Products）</option>
        </select></div>
      <div class="field"><label for="ex-acc">筛选账户</label><select id="ex-acc" name="account">${accOptions}</select></div>
      <div class="field"><label for="ex-cmp">目标广告系列名称或 Campaign ID</label><input id="ex-cmp" name="campaign" type="text" required value="Apex | Generic"></div>
      <div class="row-actions span-all"><button class="btn primary" type="submit">${icon("download")}下载平台批量上传 CSV</button></div>
    </form>
  </div>`;
}

function reviewPage() {
  const drafts = state.drafts;
  const pending = drafts.filter(d => d.status === "pending");
  const approved = drafts.filter(d => d.status === "approved");
  const executed = drafts.filter(d => ["executed", "observed"].includes(d.status));
  const openCands = state.candidates.filter(c => c.status === "open");
  return `${pageHead(PAGES.review, `
      <a class="btn" href="/api/export?kind=review">${icon("download")}导出审批记录</a>
      <button class="btn primary" type="button" data-act="scan">${icon("refresh")}重跑巡检</button>`)}
    <div class="stats">
      <div class="stat"><span>待审批草稿</span><strong>${pending.length}</strong><small>需另一位成员批准</small></div>
      <div class="stat"><span>已批准待执行</span><strong>${approved.length}</strong><small>写入前再次校验</small></div>
      <div class="stat"><span>已执行与观察</span><strong>${executed.length}</strong><small>沙箱回执留痕</small></div>
      <div class="stat"><span>开放候选池</span><strong>${openCands.length}</strong><small>可直接建草稿</small></div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-head"><div><h2>待审批队列</h2><p>创建人与审批人须为不同成员；预检未通过项请先核查原因。</p></div></div>
      <div class="list">${pending.map(d => draftItem(d, "pending")).join("") || '<p class="note">当前没有待审批草稿。</p>'}</div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>已批准 / 待执行</h2><p>执行前重新校验平台连接状态与有效期。</p></div></div>
      <div class="list">${approved.map(d => draftItem(d, "approved")).join("") || '<p class="note">当前没有待执行草稿。</p>'}</div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>已执行与前后窗口观察</h2><p>沙箱写回验证受控链路，观察结果按已存账户日报读取，覆盖不足不伪造涨跌。</p></div></div>
      <div class="list">${executed.map(d => draftItem(d, "done")).join("") || '<p class="note">还没有已执行记录。</p>'}</div>
    </div>

    ${bulkExportCard()}
    ${changeLogCard()}

    <div class="card">
      <div class="card-head"><div><h2>候选池</h2><p>来自巡检的待复核项，可单条预检或生成受控草稿。</p></div>
        <div class="page-actions"><a class="btn" href="/api/export?kind=candidates">${icon("download")}导出候选</a></div></div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="巡检候选池表"><table>
        <thead><tr><th>候选</th><th>账户</th><th>级别</th><th class="num">指标</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${state.candidates.map(c => `<tr>
          <td class="wrap"><b>${h(c.title)}</b><div class="note">${h(c.evidence)}</div></td>
          <td class="wrap note">${h(c.account_name)}</td>
          <td><span class="sev ${c.severity}"></span> ${c.severity === "high" ? "高" : "中"}</td>
          <td class="num">${c.metric_unit === "x" ? ratio(c.metric_value) : money(c.metric_value)}</td>
          <td><span class="chip">${h({ open: "待处理", drafted: "已建草稿", executed: "已执行", rejected: "已退回" }[c.status] ?? c.status)}</span></td>
          <td><div class="row-actions" style="margin:0"><button class="btn" type="button" data-act="preflight" data-id="${h(c.id)}">预检</button>
            <button class="btn primary" type="button" data-act="draft-from" data-id="${h(c.id)}">建草稿</button></div></td>
        </tr>`).join("") || '<tr><td colspan="6" class="note">候选池为空，请先运行巡检。</td></tr>'}</tbody>
      </table></div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2>审计操作记录</h2><p>谁在什么时间、对什么对象执行了什么动作，全量留痕。</p></div>
        <div class="page-actions"><a class="btn" href="/api/export?kind=audit">${icon("download")}导出审计 CSV</a></div></div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="操作审计日志表"><table>
        <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>说明</th></tr></thead>
        <tbody>${state.audit.slice(0, 24).map(a => `<tr>
          <td class="tabular-inline">${h(a.at.slice(0, 16).replace("T", " "))}</td>
          <td>${h(a.actor)}</td><td><code>${h(a.action)}</code></td>
          <td class="note">${h(a.object_type)} · ${h(a.object_id)}</td><td class="wrap">${h(a.detail)}</td></tr>`).join("")}</tbody>
      </table></div>
    </div>`;
}

function draftItem(d, mode) {
  const pf = d.preflight;
  const act = d.action;
  const checks = (pf?.checks ?? []).map(c => typeof c === "string" ? { label: c, ok: true } : c).map(c => `<span class="chip ${c.ok ? "ok" : "bad"}">${h(c.label)}</span>`).join(" ");
  const obs = act?.observation ? JSON.parse(act.observation) : null;
  return `<div class="item"><div class="item-main">
    <div class="t">${h(d.summary)}</div>
    <div class="d">${h(actionLabel(d.action_type))} · ${h(d.account_name)} · 创建人 ${h(d.created_by)}${d.approved_by ? " · 批准人 " + h(d.approved_by) : ""}</div>
    <div class="row-actions">${checks}
      <button class="btn" type="button" data-act="draft-detail" data-id="${h(d.id)}">详情</button>
      ${mode === "pending" ? `<button class="btn primary" type="button" data-act="approve" data-id="${h(d.id)}">批准</button>
        <button class="btn danger" type="button" data-act="reject" data-id="${h(d.id)}">退回</button>` : ""}
      ${mode === "approved" && act ? `<button class="btn primary" type="button" data-act="execute" data-id="${h(act.id)}">执行沙箱写回</button>` : ""}
      ${mode === "done" && act ? `<button class="btn" type="button" data-act="observe" data-id="${h(act.id)}">刷新前后窗口观察</button>` : ""}
    </div>
    ${obs ? `<div class="d note"><b>观察结论：</b>${h(obs.verdict)}（${h(obs.window ?? "")} · 花费 ${pct(obs.spendDeltaPct)} · CPA ${pct(obs.cpaDeltaPct)}）</div>` : ""}
  </div>
  <div class="item-side"><span class="chip ${d.status === "pending" ? "warn" : d.status === "rejected" ? "bad" : "ok"}">${h(statusText(d.status))}</span></div></div>`;
}

function accountsPage() {
  const rows = state.boot.freshness;
  const meta = state.boot.platformMeta;
  const stratMap = new Map((state.boot.strategies ?? []).map(s => [s.account_id, s]));
  const connOf = p => state.boot.connections.find(c => c.platform === p);
  return `${pageHead(PAGES.accounts, `<button class="btn primary" type="button" data-act="goto-connections">${icon("plug")}平台授权连接</button>`)}
    <div class="card">
      <div class="card-head"><div><h2>已连广告户与数据新鲜度</h2><p>账户发现不等于已获读取权；逐账户核对连接、末日、缺失自然日与独立目标。</p></div>
        <span class="chip">${rows.length} 个账户</span></div>
      <div class="table-wrap" tabindex="0" role="region" aria-label="已连广告账户表"><table>
        <thead><tr><th>平台</th><th>账户</th><th>时区</th><th>连接</th><th class="num">末日</th><th class="num">已存天数</th><th>近期缺口（近14天）</th><th>独立目标</th><th>状态</th></tr></thead>
        <tbody>${rows.map(r => {
          const conn = connOf(r.platform);
          const strat = stratMap.get(r.account_id);
          const chip = !conn ? '<span class="chip">未连接</span>' : conn.status === "connected" ? '<span class="chip ok">已连接</span>' : conn.status === "degraded" ? '<span class="chip warn">降级</span>' : '<span class="chip bad">已过期</span>';
          const gaps = !r.missing_dates?.length ? "无缺口" : r.missing_dates.length <= 2 ? r.missing_dates.join("、") : `${r.missing_dates.slice(0, 2).join("、")} 等 ${r.missing_dates.length} 天`;
          const stratText = strat ? `CPA ${strat.target_cpa ? money(strat.target_cpa) : "-"} / ROAS ${strat.target_roas ? strat.target_roas + "×" : "-"}${strat.break_even_roas ? ` (盈亏 ${strat.break_even_roas}×)` : ""}` : "使用全局";
          return `<tr><td><span class="chip blue">${h(meta[r.platform]?.short ?? r.platform)}</span></td>
            <td class="wrap"><b>${h(r.name)}</b></td>
            <td class="note">${h(r.timezone)}</td><td>${chip}</td>
            <td class="num">${h(r.last_date ?? "-")}</td><td class="num">${r.days} 天</td>
            <td class="note">${h(gaps)}</td>
            <td class="note">${h(stratText)}</td>
            <td>${r.state === "ready" ? '<span class="chip ok">完整</span>' : r.state === "partial" ? `<span class="chip warn">${h(r.label)}</span>` : '<span class="chip bad">无数据</span>'}</td></tr>`;
        }).join("")}</tbody>
      </table></div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>导入平台导出 CSV</h2><p>支持八列标准模板（date, channel, account, dimension, name, spend, value, conversions）及可选诊断列（http_status, stock, setting_issue）；空白转化或价值保留为未知，不补零。</p></div>
        <div class="page-actions"><a class="btn" href="/examples/synthetic-report.csv" download>下载合成样本 CSV</a></div></div>
      <div class="field"><label for="import-file">选择 UTF-8 CSV 文件上传导入</label><input id="import-file" type="file" accept=".csv,text/csv" data-import></div>
      ${state.lastImportResult ? `<div class="notice ${state.lastImportResult.error ? "warn" : ""}" style="margin-top:12px">${h(state.lastImportResult.text)}</div>` : ""}
    </div>`;
}

function connectionsPage() {
  const meta = state.boot.platformMeta;
  return `${pageHead(PAGES.connections, `<button class="btn primary" type="button" data-act="goto-accounts">${icon("link")}查看已连账户</button>`)}
    <div class="card">
      <div class="card-head"><div><h2>平台授权连接</h2><p>只读模式为默认；广告修改需要单独授权路径与双人人工审批。</p></div></div>
      <div class="list">${state.boot.connections.map(c => `
        <div class="item"><div class="item-main">
          <div class="t">${h(meta[c.platform]?.label ?? c.platform)} · ${h(c.label)}</div>
          <div class="d">授权范围 <code>${h(c.scopes)}</code> · 模式 ${h(c.mode)} · 最近同步 ${h((c.last_sync_at ?? "-").slice(0, 16).replace("T", " "))}</div>
          <div class="d note">${h(c.detail)}</div>
        </div>
        <div class="item-side">
          ${c.status === "connected" ? '<span class="chip ok">已连接</span>' : c.status === "degraded" ? '<span class="chip warn">降级</span>' : '<span class="chip bad">已过期</span>'}
          <button class="btn" type="button" data-act="reconnect" data-id="${h(c.id)}">${c.status === "expired" ? "重新授权" : "刷新状态"}</button>
        </div></div>`).join("")}</div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>失败排查与权限边界</h2><p>授权过期时读取在调用前停止，不退回伪造数据。</p></div></div>
      <dl class="kv">
        <dt>invalid_grant</dt><dd>表示授权不能续用，需由有权账户持有人沿正常产品流程重新授权。</dd>
        <dt>连接成功但指标缺失</dt><dd>连接成功不是采集完成回执；缺行继续保留缺失，绝不补零。</dd>
        <dt>只读与写入隔离</dt><dd>Google 的只读与读写共用 OAuth scope，实际边界由账户角色与受控审批共同约束。</dd>
      </dl>
    </div>`;
}

function fundingPage() {
  const f = state.boot.funding;
  return `${pageHead(PAGES.funding, `<button class="btn primary" type="button" data-act="topup">${icon("wallet")}登记充值</button>`)}
    <div class="grid two">
      <div class="card">
        <div class="card-head"><div><h2>预付美金户余额</h2><p>用于跨渠道消耗抵扣，按对公入账与消耗流水核对。</p></div></div>
        <div class="stats" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <div class="stat"><span>可用余额</span><strong>${money(f.balance)}</strong><small>币种 USD</small></div>
          <div class="stat"><span>最近一笔抵扣</span><strong>${money(f.rows.filter(r => r.kind === "deduct").slice(0, 1).reduce((s, r) => s + r.amount, 0))}</strong><small>按周期消耗结算</small></div>
        </div>
        <p class="note" style="margin-top:12px">余额与流水仅用于本地台账核对，不触发真实资金划拨。</p>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>入账与抵扣流水</h2><p>逐笔保留备注与结余。</p></div></div>
        <div class="list">${f.rows.map(r => `<div class="item"><div class="item-main">
          <div class="t">${r.kind === "topup" ? "电汇充值" : "消耗抵扣"} ${money(r.amount)}</div>
          <div class="d note">${h(r.note)} · ${h(r.at.slice(0, 10))}</div>
        </div><div class="item-side"><span class="tabular-inline">结余 ${money(r.balance_after)}</span></div></div>`).join("")}</div>
      </div>
    </div>`;
}

function connectorsPage() {
  const keys = state.boot.keys;
  const endpoint = location.origin + "/mcp";
  const mr = state.lastMcpResult;
  return `${pageHead(PAGES.connectors, `<button class="btn primary" type="button" data-act="key-new">${icon("spark")}创建 MCP 密钥</button>`)}
    <div class="grid two">
      <div class="stack">
        <div class="card">
          <div class="card-head"><div><h2>远程 MCP 接入配置</h2><p>支持 OAuth 2.1（PKCE S256）与范围化 Bearer 密钥；默认 100% 只读。</p></div></div>
          <pre class="code">{
  "mcpServers": {
    "gravityads": {
      "url": "${h(endpoint)}",
      "headers": { "Authorization": "Bearer YOUR_SCOPED_WORKSPACE_KEY" }
    }
  }
}</pre>
          <p class="note" style="margin-top:10px">密钥仅保存在本机 SQLite 并脱敏展示；切勿将明文密钥粘贴到公开对话。</p>
        </div>
        <div class="card">
          <div class="card-head"><div><h2>MCP 只读调用测试</h2><p>以 <code>source_policy=warehouse_only</code> 读取已存数据并写入审计日志，不触发实时采集。</p></div></div>
          <form class="stack" data-form="mcp-test">
            <div class="field"><label for="t-acc">测试账户</label>
              <select id="t-acc" name="account">${state.boot.accounts.map(a => `<option value="${h(a.id)}">${h(a.name)}</option>`).join("")}</select></div>
            <div class="grid two">
              <div class="field"><label for="t-tool">MCP 工具</label>
                <select id="t-tool" name="tool">${TOOLS.filter(t => t[2] === "read").map(([n, d]) => `<option value="${n}">${n} · ${h(d)}</option>`).join("")}</select></div>
              <div class="field"><label for="t-days">读取天数</label><input id="t-days" name="days" type="number" min="1" max="90" value="7"></div>
            </div>
            <div class="row-actions"><button class="btn primary" type="submit">执行只读测试</button></div>
          </form>
          ${mr ? (mr.ok
            ? `<div class="notice" style="margin-top:12px">${icon("shield")} <div><b>${h(mr.tool)}</b> · <code>source_policy=${h(mr.source_policy)}</code> · 账户日覆盖 ${mr.coverage.accountDays}/${mr.coverage.expectedAccountDays}<br>花费 ${money(mr.current.spend)} · 归因价值 ${money(mr.current.value)} · ROAS ${ratio(mr.current.roas)}<div class="note">${h(mr.note)}</div></div></div>`
            : `<div class="notice warn" style="margin-top:12px">调用被拦截：${h(mr.message)}</div>`) : ""}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>工作区 API 密钥</h2><p>创建时仅展示一次明文；轮换会立即作废旧密钥。</p></div></div>
        <div class="list">${keys.map(k => `
          <div class="item"><div class="item-main">
            <div class="t">${h(k.name)}</div>
            <div class="d"><code>${h(k.prefix)}••••</code> · 范围 <code>${h(k.scopes)}</code></div>
            <div class="d note">创建 ${h(k.created_at.slice(0, 10))}${k.last_used_at ? " · 最近调用 " + h(k.last_used_at.slice(0, 16).replace("T", " ")) : " · 尚未调用"}${k.rotated_at ? " · 已轮换" : ""}</div>
          </div><div class="item-side">
            <span class="chip ${k.status === "active" ? "ok" : "bad"}">${k.status === "active" ? "有效" : "已撤销"}</span>
            <button class="btn" type="button" data-act="key-rotate" data-id="${h(k.id)}">轮换</button>
            <button class="btn danger" type="button" data-act="key-revoke" data-id="${h(k.id)}">撤销</button>
          </div></div>`).join("")}</div>
      </div>
    </div>`;
}

function billingPage() {
  const usage = state.boot.usage;
  return `${pageHead(PAGES.billing, `<button class="btn primary" type="button" data-act="upgrade">套餐说明</button>`)}
    <div class="grid two">
      <div class="card">
        <div class="card-head"><div><h2>当前方案 · ${h(state.boot.workspace.plan === "free" ? "Free" : state.boot.workspace.plan)}</h2><p>免费方案含 5,000 次 MCP 调用与 10 个已连账户；达到上限前提前预警。</p></div></div>
        <div class="stats" style="grid-template-columns:repeat(2,minmax(0,1fr))">
          <div class="stat"><span>工作区</span><strong>${h(state.boot.workspace.name)}</strong><small>${h(state.boot.workspace.tagline)}</small></div>
          <div class="stat"><span>团队席位</span><strong>${state.boot.members.length}</strong><small>含 1 位待接受邀请</small></div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>本月用量计量</h2><p>按工作区汇总统计并记入审计台账。</p></div></div>
        <div class="list">${usage.map(u => {
          const p = Math.min(100, Math.round((u.quantity / u.quota) * 100));
          return `<div class="item"><div class="item-main">
            <div class="t">${h({ mcp_calls: "MCP 调用次数", connected_accounts: "已连广告账户", exports: "报表导出次数", seats: "成员席位" }[u.metric] ?? u.metric)}</div>
            <div class="d note">${plain(u.quantity)} / ${plain(u.quota)} ${h(u.unit)}</div>
            <div class="meter"><i style="width:${p}%"></i></div>
          </div><div class="item-side"><span class="chip ${p > 85 ? "warn" : ""}">${p}%</span></div></div>`;
        }).join("")}</div>
      </div>
    </div>`;
}

function settingsPage() {
  const s = state.boot.settings;
  const ws = state.boot.workspace;
  return `${pageHead(PAGES.settings)}
    <div class="grid two">
      <div class="card">
        <div class="card-head"><div><h2>工作区基础口径</h2><p>口径默认应用于本工作区全部报表对比。</p></div></div>
        <dl class="kv">
          <dt>工作区名称</dt><dd>${h(ws.name)}</dd>
          <dt>业务类型</dt><dd>${h(ws.tagline)}</dd>
          <dt>默认时区</dt><dd>${h(ws.timezone)}</dd>
          <dt>结算币种</dt><dd>${h(ws.currency)}</dd>
          <dt>归因窗口</dt><dd>${h(ws.attribution_window)}</dd>
          <dt>默认首页</dt><dd>${h(PAGES[ws.default_page]?.title ?? ws.default_page)}</dd>
        </dl>
      </div>
      <div class="card">
        <div class="card-head"><div><h2>成员与审批角色</h2><p>启用双人审批时，审批人须与草稿创建人为不同成员。</p></div></div>
        <div class="table-wrap" tabindex="0" role="region" aria-label="工作区成员表"><table>
          <thead><tr><th>成员</th><th>邮箱</th><th>角色</th><th>状态</th></tr></thead>
          <tbody>${state.boot.members.map(m => `<tr><td><b>${h(m.name)}</b></td><td class="note">${h(m.email)}</td>
            <td><span class="chip ${m.role === "owner" ? "blue" : ""}">${h({ owner: "所有者", reviewer: "审批人", viewer: "只读" }[m.role] ?? m.role)}</span></td>
            <td>${m.status === "active" ? '<span class="chip ok">已加入</span>' : '<span class="chip warn">待接受</span>'}</td></tr>`).join("")}</tbody>
        </table></div>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><div><h2>全局巡检阈值与安全护栏</h2><p>保存后立即影响下一次巡检与候选预检。</p></div></div>
      <form class="grid four" data-form="settings">
        <div class="field"><label for="s-zero">零转化最低花费 (USD)</label><input id="s-zero" name="zeroConversionSpend" type="number" min="1" step="any" required value="${s.rules.zeroConversionSpend}"></div>
        <div class="field"><label for="s-pspend">高回报商品最低花费 (USD)</label><input id="s-pspend" name="productSpend" type="number" min="1" step="any" required value="${s.rules.productSpend}"></div>
        <div class="field"><label for="s-proas">高回报商品最低 ROAS (倍)</label><input id="s-proas" name="productRoas" type="number" min="0.1" step="any" required value="${s.rules.productRoas}"></div>
        <div class="field"><label for="s-creative">素材 CPA 最小涨幅 (%)</label><input id="s-creative" name="creativeIncrease" type="number" min="1" step="any" required value="${s.rules.creativeIncrease}"></div>
        <div class="field"><label for="s-roas">全局目标 ROAS (倍)</label><input id="s-roas" name="roas" type="number" min="0.1" step="any" required value="${s.targets.roas}"></div>
        <div class="field"><label for="s-cpa">全局目标 CPA (USD)</label><input id="s-cpa" name="cpa" type="number" min="1" step="any" required value="${s.targets.cpa}"></div>
        <div class="field"><label for="s-delta">单次预算调整上限 (%)</label><input id="s-delta" name="maxDailyBudgetDeltaPct" type="number" min="1" step="1" required value="${s.guardrails.maxDailyBudgetDeltaPct}"></div>
        <div class="field"><label for="s-dual">强制双人审批</label>
          <select id="s-dual" name="requireDualApproval"><option value="true"${s.guardrails.requireDualApproval ? " selected" : ""}>开启</option><option value="false"${!s.guardrails.requireDualApproval ? " selected" : ""}>关闭</option></select></div>
        <div class="row-actions span-all"><button class="btn primary" type="submit">保存工作区设置</button></div>
      </form>
    </div>
    ${strategyCard(false)}`;
}

const RENDERERS = {
  overview: overviewPage, workbench: workbenchPage, review: reviewPage,
  accounts: accountsPage, connections: connectionsPage, funding: fundingPage,
  connectors: connectorsPage, billing: billingPage, settings: settingsPage,
};

async function render() {
  await loadBootstrap();
  if (["overview", "workbench"].includes(state.page)) await loadMetrics();
  if (state.page === "review" || state.page === "workbench") {
    await loadCandidates();
    await loadDrafts();
  }
  if (state.page === "review") await loadAudit();
  if (state.page === "workbench" && ["terms", "products", "creatives"].includes(state.tab)) {
    await loadDims(state.tab);
    if (state.tab === "terms" && state.termsView === "ngram") await loadNgrams();
  }
  if (state.page === "workbench" && state.tab === "reports") await loadBrief();
  state.health = state.boot.health;
  renderNav();
  renderChrome();
  view.innerHTML = RENDERERS[state.page]();
  document.title = `投放台 · ${PAGES[state.page].title}`;
}

function go(page, tab) {
  const hash = "#/" + page + (tab ? "/" + tab : "");
  if (location.hash === hash) { render(); return; }
  location.hash = hash;
}

async function withBusy(fn, trigger) {
  if (state.busy) return;
  state.busy = true;
  const act = trigger?.dataset?.act;
  const id = trigger?.dataset?.id;
  if (trigger) { trigger.disabled = true; trigger.setAttribute("aria-busy", "true"); }
  try {
    await fn();
  } catch (error) {
    toast(error.message, true);
  } finally {
    state.busy = false;
    if (trigger?.isConnected) {
      trigger.disabled = false;
      trigger.removeAttribute("aria-busy");
    } else if (act && !$("#modal").open) {
      const selector = id ? `[data-act="${act}"][data-id="${CSS.escape(id)}"]` : `[data-act="${act}"]`;
      view.querySelector(selector)?.focus();
    }
  }
}

const ACTIONS = {
  "run-confirm": (_, el) => {
    const fn = pendingConfirm;
    closeModal();
    if (fn) return withBusy(fn, el);
  },
  scan: (_, el) => withBusy(async () => {
    const out = await api("/api/scan", { method: "POST" });
    invalidate();
    toast(`巡检完成：共命中 ${out.found} 条候选（新增 ${out.added} 条，高优 ${out.summary.high} 条）。`);
    await render();
  }, el),
  "health-scan": (_, el) => withBusy(async () => {
    const out = await api("/api/health/scan", { method: "POST" });
    state.health = { summary: out.summary, findings: out.findings };
    state.boot.health = state.health;
    toast(`12 项体检完成：${out.summary.high} 项高风险，估算敞口 ${money(out.summary.exposure)}/日。`);
    await render();
  }, el),
  "health-drafts": (_, el) => withBusy(async () => {
    const open = state.health.findings.filter(f => f.state === "open" || f.state === "partial");
    if (!open.length) { toast("没有需要修复的默认开关。"); return; }
    let made = 0;
    for (const f of open) {
      const account = state.boot.accounts.find(a => a.platform === f.platform);
      if (!account) continue;
      await api("/api/drafts", { method: "POST", body: JSON.stringify({
        account_id: account.id, action_type: "fix_setting", entity_type: "account_setting", entity_id: f.id,
        summary: `关闭默认开关 · ${f.name}`, reason: f.evidence, payload: { setting: f.id, remediation: f.remediation },
      })});
      made += 1;
    }
    invalidate();
    toast(`已为全部 ${made} 项开启开关生成修复草稿，可在「优化审批与导出」统一审批。`);
    await render();
  }, el),
  "terms-view": (id, el) => withBusy(async () => {
    state.termsView = id;
    await render();
  }, el),
  "brief-kind": (id, el) => withBusy(async () => {
    state.briefKind = id;
    loaded.brief = false;
    await render();
  }, el),
  "clear-dates": (_, el) => withBusy(async () => {
    state.filters.start = "";
    state.filters.end = "";
    invalidate();
    await render();
  }, el),
  "strategy-clear": (id, el) => confirmAction("恢复全局阈值", "确定清除该账户的独立策略目标，改回使用工作区全局阈值吗？", "确认恢复", async () => {
    await api("/api/strategies", { method: "POST", body: JSON.stringify({ account_id: id, targetCpa: "", targetRoas: "", margin: "" }) });
    invalidate();
    toast("已恢复使用工作区全局阈值。");
    await render();
  }, el),
  "budget-del": (id, el) => confirmAction("删除预算计划", "删除后该周期预算计划将从本机移除，是否继续？", "确认删除", async () => {
    await api(`/api/budgets/${encodeURIComponent(id)}/delete`, { method: "POST" });
    invalidate();
    toast("预算计划已删除。");
    await render();
  }, el),
  "alert-del": (id, el) => confirmAction("删除告警规则", "删除后将不再监测该指标阈值，是否继续？", "确认删除", async () => {
    await api(`/api/alerts/${encodeURIComponent(id)}/delete`, { method: "POST" });
    invalidate();
    toast("告警规则已删除。");
    await render();
  }, el),
  "change-del": (id, el) => confirmAction("删除变更记录", "确定删除这条优化变更历史记录吗？", "确认删除", async () => {
    await api(`/api/changes/${encodeURIComponent(id)}/delete`, { method: "POST" });
    invalidate();
    toast("变更记录已删除。");
    await render();
  }, el),
  "copy-text": (_, el) => withBusy(async () => {
    const node = document.getElementById(`prompt-${el.dataset.idx}`);
    if (!node) return;
    await navigator.clipboard.writeText(node.textContent);
    toast("已复制提示词到剪贴板。");
  }, el),
  preflight: (id, el) => withBusy(async () => {
    const out = await api(`/api/candidates/${encodeURIComponent(id)}/preflight`, { method: "POST" });
    openModal(
      "候选预检结果",
      out.ok ? "全部检查通过，可生成草稿并进入审批。" : "存在未通过检查项，需补充复核后方可执行。",
      `<div class="list">${out.checks.map(c => `<div class="item"><div class="item-main"><div class="t">${c.ok ? "通过" : "未通过"} · ${h(c.label)}</div><div class="d note">${h(c.note)}</div></div><div class="item-side"><span class="chip ${c.ok ? "ok" : "bad"}">${c.ok ? "OK" : "阻断"}</span></div></div>`).join("")}</div>`,
      `<button class="btn primary" type="button" data-act="close-modal">关闭</button>`,
      el,
    );
  }, el),
  "draft-from": (id, el) => withBusy(async () => {
    const cand = state.candidates.find(c => c.id === id);
    const payload = cand?.action_type === "add_negative"
      ? { matchType: "EXACT", scope: "campaign", brandReviewed: true, term: cand.title.replace(/^否词候选 · /, "") }
      : undefined;
    const out = await api("/api/drafts", { method: "POST", body: JSON.stringify({ candidate_id: id, payload }) });
    invalidate();
    toast(out.preflight.ok ? "已加入审批队列（可在左侧「优化审批与导出」统一复核）。" : "草稿已生成，请前往审批台核对预检提示。", !out.preflight.ok);
    await render();
  }, el),
  "draft-row": (id, el) => withBusy(async () => {
    const kind = el.dataset.kind;
    const row = (state.dims[kind] ?? []).find(r => r.id === id);
    if (!row) return;
    const actionType = kind === "creatives" ? "rotate_creative" : kind === "products" ? "pause_entity" : "add_negative";
    const payload = actionType === "add_negative" ? { matchType: "EXACT", scope: "campaign", brandReviewed: true, term: row.name } : undefined;
    await api("/api/drafts", { method: "POST", body: JSON.stringify({
      account_id: row.account_id,
      action_type: actionType,
      entity_type: kind === "terms" ? "search_term" : "campaign",
      entity_id: row.id,
      summary: `${kind === "terms" ? "否词" : kind === "products" ? "暂停商品" : "轮换素材"} · ${row.name}`,
      reason: row.flags.join("；") || `人工复核（花费 ${money(row.spend)}）`,
      payload,
    })});
    invalidate();
    toast(`已将「${row.name}」加入审批队列，可继续筛选或前往审批台统一处理。`);
    await render();
  }, el),
  "draft-ngram": (_, el) => withBusy(async () => {
    const gram = el.dataset.gram;
    const accountId = el.dataset.account;
    await api("/api/drafts", { method: "POST", body: JSON.stringify({
      account_id: accountId,
      action_type: "add_negative",
      entity_type: "ngram_phrase",
      entity_id: `ngram:${gram}`,
      summary: `词组否词 · ${gram}`,
      reason: `N-gram 聚合涵盖 ${el.dataset.terms} 个搜索词，累计花费 $${Number(el.dataset.spend).toFixed(2)}，已复核非品牌词根。`,
      payload: { matchType: "PHRASE", scope: "campaign", brandReviewed: true, term: gram },
    })});
    invalidate();
    toast(`已将词根「${gram}」词组否词加入审批队列，可继续挑选其余词根。`);
    await render();
  }, el),
  "draft-detail": (id, el) => {
    const d = state.drafts.find(x => x.id === id);
    if (!d) return;
    openModal(
      "受控草稿详情",
      d.summary,
      `<dl class="kv"><dt>动作类型</dt><dd><code>${h(d.action_type)}</code></dd>
        <dt>作用对象</dt><dd><code>${h(d.entity_type)} · ${h(d.entity_id)}</code></dd>
        <dt>依据理由</dt><dd>${h(d.reason)}</dd>
        <dt>受控载荷</dt><dd><pre class="code">${h(JSON.stringify(d.payload, null, 2))}</pre></dd>
        <dt>预检项</dt><dd>${d.preflight?.checks.map(c => `<span class="chip ${c.ok ? "ok" : "bad"}">${h(c.label)}</span>`).join(" ") ?? "-"}</dd></dl>`,
      `<button class="btn primary" type="button" data-act="close-modal">关闭</button>`,
      el,
    );
  },
  approve: (id, el) => withBusy(async () => {
    const out = await api(`/api/drafts/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify({}) });
    if (out.needsSecondApprover) {
      const reviewer = state.boot.members.find(m => m.role === "reviewer" && m.status === "active");
      openModal(
        "需要第二位审批人",
        out.message,
        `<p class="note">当前工作区已开启双人审批护栏。可切换至审批人 <b>${h(reviewer?.name ?? "李明")}</b> 完成批准，批准后进入待执行队列。</p>`,
        `<button class="btn" type="button" data-act="close-modal">取消</button>
         <button class="btn primary" type="button" data-act="approve-as" data-id="${h(id)}" data-approver="${h(reviewer?.name ?? "李明")}">以 ${h(reviewer?.name ?? "李明")} 批准</button>`,
        el,
      );
      return;
    }
    invalidate();
    toast("已批准，草稿进入待执行队列。");
    await render();
  }),
  "approve-as": (id, el) => withBusy(async () => {
    closeModal();
    await api(`/api/drafts/${encodeURIComponent(id)}/approve`, { method: "POST", body: JSON.stringify({ approver: el.dataset.approver }) });
    invalidate();
    toast(`已由 ${el.dataset.approver} 批准，进入待执行队列。`);
    await render();
  }),
  reject: id => withBusy(async () => {
    await api(`/api/drafts/${encodeURIComponent(id)}/reject`, { method: "POST", body: JSON.stringify({ note: "复核后退回补充证据" }) });
    invalidate();
    toast("已退回草稿。");
    await render();
  }),
  execute: id => withBusy(async () => {
    await api(`/api/actions/${encodeURIComponent(id)}/execute`, { method: "POST" });
    invalidate();
    toast("沙箱写回完成，已同步记入优化变更日志。");
    await render();
  }),
  observe: id => withBusy(async () => {
    const out = await api(`/api/actions/${encodeURIComponent(id)}/observe`, { method: "POST" });
    invalidate();
    toast(`观察已更新：${out.observation.verdict}`);
    await render();
  }),
  "key-new": (_, el) => openModal(
    "创建 MCP 工作密钥",
    "范围决定该密钥允许读取的内容；默认只读指标与候选。",
    `<div class="field"><label for="k-name">密钥名称</label><input id="k-name" type="text" value="Codex · 只读工作密钥"></div>
     <div class="field" style="margin-top:12px"><label for="k-scope">授权范围</label>
       <select id="k-scope"><option value="read:metrics,read:candidates">只读指标 + 候选</option>
       <option value="read:metrics">仅指标</option>
       <option value="read:metrics,read:candidates,read:brief">只读指标 + 候选 + 简报</option></select></div>`,
    `<button class="btn" type="button" data-act="close-modal">取消</button><button class="btn primary" type="button" data-act="key-create">创建密钥</button>`,
    el,
  ),
  "key-create": () => withBusy(async () => {
    const name = $("#k-name").value || "新工作密钥";
    const scopes = $("#k-scope").value.split(",");
    const out = await api("/api/keys", { method: "POST", body: JSON.stringify({ name, scopes }) });
    invalidate();
    openModal("密钥已创建", out.notice, `<code class="code">${h(out.secret)}</code>`,
      `<button class="btn primary" type="button" data-act="close-modal-refresh">我已妥善保存</button>`);
  }),
  "key-rotate": (id, el) => confirmAction("轮换工作密钥", "轮换后旧密钥将立即失效，调用方需更换为新密钥，是否继续？", "确认轮换", async () => {
    const out = await api(`/api/keys/${encodeURIComponent(id)}/rotate`, { method: "POST" });
    invalidate();
    openModal("密钥已轮换", out.notice, `<code class="code">${h(out.secret)}</code>`,
      `<button class="btn primary" type="button" data-act="close-modal-refresh">我已妥善保存</button>`, el);
  }, el),
  "key-revoke": (id, el) => confirmAction("撤销工作密钥", "撤销后该密钥无法恢复，所有使用它的连接将立即停止读取，是否继续？", "确认撤销", async () => {
    await api(`/api/keys/${encodeURIComponent(id)}/revoke`, { method: "POST" });
    invalidate();
    toast("密钥已撤销。");
    await render();
  }, el),
  reminder: (id, el) => withBusy(async () => {
    const next = el.getAttribute("aria-pressed") !== "true";
    state.boot.reminders = await api(`/api/reminders/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ enabled: next }) });
    toast(next ? "已启用提醒。" : "已停用提醒。");
    await render();
  }),
  "default-home": () => withBusy(async () => {
    const next = state.boot.workspace.default_page === "workbench" ? "overview" : "workbench";
    await api("/api/settings", { method: "POST", body: JSON.stringify({ default_page: next }) });
    invalidate();
    toast(next === "workbench" ? "已将工作台设为默认首页。" : "已将投放概览设为默认首页。");
    await render();
  }),
  topup: (_, el) => openModal(
    "登记预付充值",
    "仅记录本地台账流水，不触发真实资金扣划。",
    `<div class="field"><label for="f-amount">充值金额 (USD)</label><input id="f-amount" type="number" min="1" step="any" value="5000"></div>
     <div class="field" style="margin-top:12px"><label for="f-note">入账备注</label><input id="f-note" type="text" value="对公电汇入账"></div>`,
    `<button class="btn" type="button" data-act="close-modal">取消</button><button class="btn primary" type="button" data-act="topup-save">确认登记</button>`,
    el,
  ),
  "topup-save": () => withBusy(async () => {
    await api("/api/funding/topup", { method: "POST", body: JSON.stringify({ amount: Number($("#f-amount").value), note: $("#f-note").value }) });
    closeModal(); invalidate();
    toast("充值流水已登记。");
    await render();
  }),
  reconnect: id => withBusy(async () => {
    await api(`/api/connections/${encodeURIComponent(id)}/refresh`, { method: "POST" });
    invalidate();
    toast("连接状态已刷新。");
    await render();
  }),
  "reload-dims": (_, el) => withBusy(async () => {
    loaded.dims[el.dataset.kind] = false;
    loaded.ngrams = false;
    await render();
    toast("数据已刷新。");
  }),
  "save-settings": () => withBusy(async () => {
    const form = document.querySelector('[data-form="settings"]');
    const data = Object.fromEntries(new FormData(form).entries());
    await api("/api/settings", { method: "POST", body: JSON.stringify({
      rules: { zeroConversionSpend: Number(data.zeroConversionSpend), productSpend: Number(data.productSpend), productRoas: Number(data.productRoas), creativeIncrease: Number(data.creativeIncrease) },
      targets: { roas: Number(data.roas), cpa: Number(data.cpa) },
      guardrails: { maxDailyBudgetDeltaPct: Number(data.maxDailyBudgetDeltaPct), requireDualApproval: data.requireDualApproval === "true" },
    })});
    invalidate();
    toast("工作区设置已保存。");
    await render();
  }),
  upgrade: (_, el) => openModal(
    "方案配额说明",
    "Free · 5,000 次 MCP 调用 / 10 个账户；Pro · 50,000 次 / 50 个账户 / 双人审批；Team · 不限账户与企业审计导出。",
    `<p class="note">本地复刻版不接入在线支付；全部核心巡检、双人审批、N-gram 与导出能力在本机完整开放。</p>`,
    `<button class="btn primary" type="button" data-act="close-modal">知道了</button>`,
    el,
  ),
  "close-modal": () => closeModal(),
  "close-modal-refresh": () => { closeModal(); render(); },
  "goto-workbench": () => go("workbench"),
  "goto-accounts": () => go("accounts"),
  "goto-connections": () => go("connections"),
  "open-settings": () => go("settings"),
  "open-demo": (_, el) => withBusy(async () => {
    const first = state.boot.accounts[0];
    openModal(
      "本机预置合成账户",
      "共 6 个跨平台账户（基准日 2026-12-01），其中 Pinterest 模拟授权过期滞后 3 天，用于验证缺失日保护。",
      `<div class="list">${state.boot.accounts.map(a => `<div class="item"><div class="item-main"><div class="t">${h(a.name)}</div><div class="d note">${h(a.external_id)} · ${h(a.timezone)} · ${h(a.currency)}</div></div></div>`).join("")}</div>`,
      `<button class="btn" type="button" data-act="close-modal">关闭</button><button class="btn primary" type="button" data-act="pick-account" data-id="${h(first.id)}">筛选首个账户</button>`,
      el,
    );
  }),
  "pick-account": id => withBusy(async () => {
    closeModal();
    const account = state.boot.accounts.find(a => a.id === id);
    state.filters = { ...state.filters, platform: account.platform, account: account.id };
    invalidate();
    await render();
  }),
};

document.addEventListener("click", async event => {
  const modal = $("#modal");
  if (event.target === modal) {
    const rect = modal.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    if (outside) { closeModal(); return; }
  }
  const navLink = event.target.closest("#rail nav a");
  if (navLink && $("#rail").classList.contains("open")) setDrawer(false);
  const tab = event.target.closest('[data-act="tab"]');
  if (tab) { state.tab = tab.dataset.tab; state.dimQuery = ""; go("workbench", state.tab); return; }
  const el = event.target.closest("[data-act]");
  if (!el || el.tagName === "SELECT" || el.tagName === "INPUT") return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  event.preventDefault();
  await fn(el.dataset.id, el);
});

$("#modal").addEventListener("close", () => {
  $("#modal").innerHTML = "";
  pendingConfirm = null;
  if (lastModalTrigger?.isConnected) lastModalTrigger.focus();
});

document.addEventListener("keydown", event => {
  const activeTab = event.target.closest?.('[role="tab"]');
  if (activeTab && ["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    const tabs = [...activeTab.parentElement.querySelectorAll('[role="tab"]')];
    const cur = tabs.indexOf(activeTab);
    const nextIdx = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (cur + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    const nextTab = tabs[nextIdx];
    state.tab = nextTab.dataset.tab;
    state.dimQuery = "";
    render().then(() => view.querySelector(`[data-tab="${state.tab}"]`)?.focus());
    return;
  }
  if (event.key === "Escape" && $("#rail").classList.contains("open")) {
    setDrawer(false);
    $("#menu").focus();
  }
});

document.addEventListener("input", event => {
  if (!event.target.matches("[data-dim-query]")) return;
  const pos = event.target.selectionStart;
  state.dimQuery = event.target.value;
  const panel = $("#tab-panel");
  if (panel) {
    panel.innerHTML = tabPanel();
    const next = $("#dim-q");
    if (next) { next.focus(); next.setSelectionRange(pos, pos); }
  }
});

document.addEventListener("change", async event => {
  const target = event.target;
  if (target.dataset.act === "filter") {
    const key = target.dataset.key;
    if (key === "days") {
      if (target.value === "custom") return;
      state.filters.days = Number(target.value);
      state.filters.start = "";
      state.filters.end = "";
    } else {
      state.filters[key] = target.value;
      if (key === "platform") state.filters.account = "all";
    }
    invalidate();
    await render();
    return;
  }
  if (target.dataset.act === "strategy-account") {
    state.strategyAccount = target.value;
    await render();
    $("#st-acc")?.focus();
    return;
  }
  if (target.dataset.act === "ngram-opt") {
    state[target.dataset.key] = Number(target.value);
    loaded.ngrams = false;
    await render();
    return;
  }
  if (target.dataset.act === "brief-anchor") {
    state.briefAnchor = target.value;
    loaded.brief = false;
    await render();
    return;
  }
  if (target.matches("[data-import]") && target.files?.length) {
    const file = target.files[0];
    const csvText = await file.text();
    await withBusy(async () => {
      try {
        // 优先走严格 normalizeImport 通道；若包含自建账户扩展列则退回行数组导入。
        const out = await api("/api/import", { method: "POST", body: JSON.stringify({ csv: csvText }) });
        state.lastImportResult = {
          error: Boolean(out.errors?.length),
          text: `已导入 ${out.metricRows} 行账户日报、${out.dimRows} 行明细${out.errors?.length ? `（另有 ${out.errors.length} 行未通过：${out.errors.slice(0, 2).join("；")}）` : "。未知留空字段已按 NULL 保存。"}`,
        };
        invalidate();
        toast(`成功导入 ${out.imported} 行记录。`);
        await render();
      } catch (err) {
        const parsed = parseCsv(csvText);
        const header = parsed.shift()?.map(x => x.trim().toLowerCase()) ?? [];
        const need = ["date", "channel", "account", "dimension", "name", "spend", "value", "conversions"];
        const missing = need.filter(k => !header.includes(k));
        if (missing.length) {
          state.lastImportResult = { error: true, text: `导入失败，缺少必需列：${missing.join(", ")}` };
        } else {
          state.lastImportResult = { error: true, text: err.message };
        }
        toast(state.lastImportResult.text, true);
        await render();
      }
    });
  }
});

document.addEventListener("submit", async event => {
  const form = event.target.closest("form");
  if (!form) return;
  event.preventDefault();
  const name = form.dataset.form;
  const data = Object.fromEntries(new FormData(form).entries());

  if (name === "date-range") {
    await withBusy(async () => {
      reportWindow(null, 14, { start: data.start, end: data.end });
      state.filters.start = data.start;
      state.filters.end = data.end;
      invalidate();
      await render();
      toast(`已应用日期区间：${data.start} 至 ${data.end}`);
    });
    return;
  }
  if (name === "settings") {
    await withBusy(async () => {
      await api("/api/settings", { method: "POST", body: JSON.stringify({
        rules: { zeroConversionSpend: Number(data.zeroConversionSpend), productSpend: Number(data.productSpend), productRoas: Number(data.productRoas), creativeIncrease: Number(data.creativeIncrease) },
        targets: { roas: Number(data.roas), cpa: Number(data.cpa) },
        guardrails: { maxDailyBudgetDeltaPct: Number(data.maxDailyBudgetDeltaPct), requireDualApproval: data.requireDualApproval === "true" },
      })});
      invalidate();
      toast("工作区设置已保存。");
      await render();
    }, form.querySelector('[type="submit"]'));
    return;
  }
  if (name === "strategy") {
    await withBusy(async () => {
      state.strategyAccount = data.account_id;
      await api("/api/strategies", { method: "POST", body: JSON.stringify(data) });
      invalidate();
      toast("账户策略目标已保存，重跑巡检可同步更新候选池。");
      await render();
    });
    return;
  }
  if (name === "budget") {
    await withBusy(async () => {
      await api("/api/budgets", { method: "POST", body: JSON.stringify(data) });
      invalidate();
      toast("预算计划已保存。");
      await render();
    });
    return;
  }
  if (name === "alert") {
    await withBusy(async () => {
      await api("/api/alerts", { method: "POST", body: JSON.stringify(data) });
      invalidate();
      toast("指标告警规则已保存。");
      await render();
    });
    return;
  }
  if (name === "change") {
    await withBusy(async () => {
      await api("/api/changes", { method: "POST", body: JSON.stringify(data) });
      invalidate();
      toast("优化变更已登记。");
      await render();
    });
    return;
  }
  if (name === "bulk-export") {
    const q = new URLSearchParams({ kind: data.kind, account: data.account, campaign: data.campaign });
    await withBusy(async () => {
      const res = await fetch("/api/export?" + q);
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: "导出失败。" }));
        throw new Error(err.error || "导出失败。");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data.kind}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast(`已下载 ${data.kind}.csv`);
    });
    return;
  }
  if (name === "mcp-test") {
    await withBusy(async () => {
      const out = await api("/api/mcp/test", { method: "POST", body: JSON.stringify({ tool: data.tool, days: Number(data.days), account: data.account }) });
      state.lastMcpResult = out;
      invalidate();
      await render();
      toast(out.ok ? "MCP 只读测试完成。" : "MCP 测试被连接守卫拦截。", !out.ok);
    });
    return;
  }
  if (name === "bulk") {
    await withBusy(async () => {
      const lines = String(data.items ?? "").split("\n").map(s => s.trim()).filter(Boolean);
      const count = lines.length || Math.max(1, Math.min(10, Number(data.count) || 1));
      const actionType = data.template === "negative" ? "add_negative" : data.template === "pause" ? "pause_entity" : data.template === "budget" ? "scale_budget" : data.template === "copy" ? "rotate_creative" : "fix_landing";
      for (let i = 0; i < count; i += 1) {
        const label = lines[i] || `条目 ${i + 1}`;
        const payload = actionType === "add_negative"
          ? { matchType: "EXACT", scope: "campaign", brandReviewed: true, term: label }
          : data.template === "copy"
            ? { product: label, headline: `${label} · 核心卖点直达`, benefit: data.reason }
            : undefined;
        await api("/api/drafts", { method: "POST", body: JSON.stringify({
          account_id: data.account,
          action_type: actionType,
          entity_type: actionType === "add_negative" ? "search_term" : "campaign",
          entity_id: `${data.account}-bulk-${i + 1}`,
          summary: `${data.template === "negative" ? "否词" : data.template === "copy" ? "文案创编" : "批量创编"} · ${label}`,
          reason: data.reason || "按工作区规则批量生成",
          payload,
        })});
      }
      invalidate();
      toast(`已生成 ${count} 条受控草稿，等待双人审批。`);
      await render();
    });
  }
});

window.addEventListener("hashchange", () => {
  applyRoute(location.hash);
  render().then(() => window.scrollTo(0, 0)).catch(e => toast(e.message, true));
});

$("#menu").addEventListener("click", () => setDrawer(!$("#rail").classList.contains("open")));
$("#rail-toggle").addEventListener("click", () => { setDrawer(false); $("#menu").focus(); });
$("#ws-switch").addEventListener("click", () => go("settings"));

applyRoute(location.hash || "#/workbench");
render().catch(error => {
  view.innerHTML = `<div class="card"><div class="empty">
    <h3>本地服务暂不可用</h3><p>${h(error.message)}</p>
    <div class="row"><button class="btn primary" type="button" onclick="location.reload()">重新加载</button></div></div></div>`;
});
