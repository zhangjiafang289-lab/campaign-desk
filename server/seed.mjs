import { db } from "./db.mjs";

export const ANCHOR = "2026-12-01";
export const WORKSPACE = "ws-lab";

const now = "2026-12-02T09:00:00Z";
const accounts = [
  ["goog-4829910021", "google", "Google · Apex Outdoor Gear · US Search & PMax (482-991-0021)", "482-991-0021", "America/Los_Angeles", 1480],
  ["goog-7712004388", "google", "Google · Apex Outdoor Gear · EU Brand (771-200-4388)", "771-200-4388", "Europe/London", 640],
  ["meta-120210998", "meta", "Meta · Apex Outdoor Gear · US Prospecting (act_120210998)", "act_120210998", "America/Los_Angeles", 960],
  ["msft-339182", "microsoft", "Microsoft · Apex Outdoor Gear · UK Shopping (339182)", "339182", "Europe/London", 420],
  ["tiktok-7712", "tiktok", "TikTok · Apex Outdoor Gear · US Spark Ads (7712)", "7712", "America/Los_Angeles", 380],
  ["pin-991", "pinterest", "Pinterest · Apex Outdoor Gear · US Seasonal (991)", "991", "America/New_York", 260],
];
const connections = [
  ["conn-google", "google", "ads@example.com", "adwords · analytics.readonly", "read", "connected", "2026-11-04T02:12:00Z", "2027-02-02T02:12:00Z", "2026-12-01T23:40:00Z", "OAuth 刷新正常，只读范围。"],
  ["conn-meta", "meta", "Apex Outdoor Gear 商务资产组合", "ads_read", "read", "connected", "2026-11-06T08:31:00Z", "2027-01-05T08:31:00Z", "2026-12-02T00:05:00Z", "未申请 ads_management，写入走审批后的受控通道。"],
  ["conn-microsoft", "microsoft", "Apex Outdoor Gear Ltd", "msads.manage", "read", "degraded", "2026-11-11T11:02:00Z", "2026-12-12T11:02:00Z", "2026-11-30T21:10:00Z", "报表时区 PacificTimeUSCanadaTijuana，末日延迟约 6 小时。"],
  ["conn-tiktok", "tiktok", "Apex Outdoor Gear US", "ad.read", "read", "connected", "2026-11-19T03:22:00Z", null, "2026-12-01T22:44:00Z", "Spark Ads 授权码仅绑定单一广告户。"],
  ["conn-pinterest", "pinterest", "Apex Outdoor Gear", "ads:read", "read", "expired", "2026-10-02T05:00:00Z", "2026-11-30T05:00:00Z", "2026-11-28T19:02:00Z", "刷新令牌已过期，需重新授权。"],
];

function lcg(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }
const rhythm = [0.82, 0.98, 0.88, 1.14, 0.96, 1.13, 1.08, 0.94, 1.24, 1.11, 1.05, 1.28, 1.18, 1.39];

const dims = {
  "goog-4829910021": {
    terms: [
      ["apex outdoor gear promo code", "Apex | Brand", 41.2, 9, 402.1, "", "", "", "2026-11-28"],
      ["free camping checklist pdf", "Apex | Generic", 33.8, 0, 0, "", "", "", "2026-11-27"],
      ["free tent setup guide", "Apex | Generic", 19.4, 0, 0, "", "", "", "2026-12-01"],
      ["best 3 season tent under 300", "Apex | Generic", 58.4, 6, 512.6, "", "", "", "2026-11-29"],
      ["apex tent replacement pole", "Apex | Brand", 22.1, 4, 188.4, "404", "", "", "2026-11-30"],
      ["used hiking boots near me", "Apex | Generic", 27.6, 1, 64.2, "", "", "", "2026-11-26"],
    ],
    products: [
      ["Apex Ridgeline 2P Tent", "PMax | Core", 186.4, 14, 1288.2, "", "", ""],
      ["Apex Summit 45L Pack", "PMax | Core", 92.7, 6, 640.1, "", "0", ""],
      ["Apex Trail Runner GTX", "PMax | Footwear", 74.3, 0, 0, "", "", "GTX 尺码缺货"],
      ["Apex Alpine Shell Jacket", "PMax | Apparel", 118.9, 9, 968.4, "", "", ""],
    ],
    creatives: [
      ["PMax 素材组 · 山脊日出", "PMax | Core", 96.2, 5, 402.8, "", "", ""],
      ["PMax 素材组 · 装备清单", "PMax | Core", 71.4, 1, 61.2, "", "", ""],
      ["搜索自适应 · 品牌利益点", "Apex | Brand", 44.8, 4, 384.6, "", "", ""],
    ],
  },
  "goog-7712004388": {
    terms: [
      ["apex outdoor gear uk sale", "Apex UK | Brand", 33.4, 6, 288.9, "", "", "", "2026-11-29"],
      ["cheap festival tent uk", "Apex UK | Generic", 29.1, 0, 0, "", "", "", "2026-11-27"],
      ["cheap camping tarp uk", "Apex UK | Generic", 16.5, 0, 0, "", "", "", "2026-11-30"],
      ["walking boots waterprooof", "Apex UK | Generic", 18.6, 2, 121.4, "", "", "", "2026-11-28"],
    ],
    products: [["Apex Ridgeline 2P Tent", "PMax EU", 88.2, 5, 512.4, "", "", ""]],
    creatives: [["PMax EU · 阿尔卑斯素材组", "PMax EU", 54.1, 2, 168.2, "", "", ""]],
  },
  "meta-120210998": {
    terms: [],
    products: [["Apex Ridgeline 2P Tent", "ASC | Core", 142.8, 4, 322.6, "", "", ""]],
    creatives: [
      ["短视频 · 30 秒搭帐篷", "ASC | Core", 132.4, 2, 90.4, "", "", ""],
      ["轮播图 · 七天装备清单", "ASC | Core", 96.7, 7, 626.1, "", "", ""],
      ["静态图 · 节日礼盒", "ASC | Seasonal", 61.2, 0, 0, "", "", ""],
    ],
  },
  "msft-339182": {
    terms: [["apex outdoor gear boots", "UK Shopping", 26.4, 3, 168.2, "", "", "", "2026-11-29"]],
    products: [
      ["Apex Trail Runner GTX", "UK Shopping", 64.2, 2, 148.9, "", "", ""],
      ["Apex Summit 45L Pack", "UK Shopping", 38.6, 0, 0, "", "", ""],
    ],
    creatives: [["购物广告 · 主图 A", "UK Shopping", 41.2, 1, 74.2, "", "", ""]],
  },
  "tiktok-7712": {
    terms: [],
    products: [["Apex Trail Runner GTX", "Spark | Footwear", 88.4, 2, 84.6, "", "", ""]],
    creatives: [
      ["Spark · 开箱实测", "Spark | Footwear", 96.8, 3, 112.4, "", "", ""],
      ["Spark · 露营夜话", "Spark | Brand", 72.1, 0, 0, "", "", ""],
    ],
  },
  "pin-991": {
    terms: [],
    products: [["Apex Alpine Shell Jacket", "Seasonal", 42.4, 1, 78.2, "", "", ""]],
    creatives: [["Idea Pin · 冬季穿搭", "Seasonal", 38.2, 0, 0, "", "", ""]],
  },
};

if (!db.prepare("SELECT COUNT(*) n FROM workspace").get().n) {
  const insert = sql => db.prepare(sql);
  const ws = insert("INSERT INTO workspace VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  ws.run(WORKSPACE, "demo-workspace", "demo-workspace", "free",
    "DTC 与跨境电商", "Asia/Shanghai", "USD", "7d", "workbench", "Apex Outdoor Gear", now);

  const mem = insert("INSERT INTO member VALUES (?,?,?,?,?,?)");
  mem.run("u-owner", WORKSPACE, "林夏", "owner@example.com", "owner", "active");
  mem.run("u-reviewer", WORKSPACE, "李明", "reviewer@example.com", "reviewer", "active");
  mem.run("u-viewer", WORKSPACE, "Chen", "chen@example.com", "viewer", "invited");

  const acc = insert("INSERT INTO ad_account VALUES (?,?,?,?,?,?,?,?,?)");
  for (const [id, platform, name, ext, tz, cap] of accounts) acc.run(id, WORKSPACE, platform, name, ext, tz, "USD", "active", cap);

  const con = insert("INSERT INTO connection VALUES (?,?,?,?,?,?,?,?,?,?,?)");
  for (const row of connections) con.run(row[0], WORKSPACE, ...row.slice(1));

  const met = insert("INSERT INTO metric VALUES (?,?,?,?,?,?,?)");
  for (const [id, platform] of accounts.map(a => [a[0], a[1]])) {
    let seedValue = 2166136261;
    for (const ch of id) { seedValue ^= ch.charCodeAt(0); seedValue = Math.imul(seedValue, 16777619); }
    const rand = lcg(seedValue >>> 0);
    const base = platform === "google" ? 320 : platform === "meta" ? 260 : 130;
    const roas = platform === "google" ? 3.4 : platform === "meta" ? 2.6 : 2.2;
    // Pinterest 授权在 11-28 后已过期，保持末日停在 11-28，真实反映缺口不补零。
    const stopLag = id === "pin-991" ? 3 : 0;
    for (let i = 29; i >= stopLag; i -= 1) {
      const date = new Date(Date.parse(ANCHOR + "T00:00:00Z") - i * 86400000).toISOString().slice(0, 10);
      const pulse = rhythm[(29 - i) % rhythm.length] * (0.9 + rand() * 0.22);
      const spend = Math.round(base * pulse * 100) / 100;
      const clicks = Math.round(spend / (0.9 + rand() * 0.9));
      const impressions = clicks * (26 + Math.round(rand() * 22));
      const conversions = Math.round((spend / (platform === "google" ? 26 : 34)) * 10) / 10;
      const value = Math.round(spend * roas * (0.86 + rand() * 0.3) * 100) / 100;
      met.run(id, date, impressions, clicks, spend, conversions, value);
    }
  }

  const dim = insert("INSERT INTO dim_row VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const [account, groups] of Object.entries(dims)) {
    for (const [kind, rows] of Object.entries(groups)) {
      rows.forEach((row, index) => {
        const [name, campaign, spend, conversions, value, http, stock, issue, rowDate = "2026-11-30"] = row;
        dim.run(kind + "-" + account + "-" + index, account, kind, name, campaign, spend, Math.round(spend / 1.2), conversions, value, http, stock, issue, "", rowDate);
      });
    }
  }

  const set = insert("INSERT INTO setting VALUES (?,?,?)");
  set.run(WORKSPACE, "rules", JSON.stringify({ zeroConversionSpend: 25, productSpend: 50, productRoas: 3, creativeIncrease: 30 }));
  set.run(WORKSPACE, "targets", JSON.stringify({ roas: 3.2, cpa: 45 }));
  set.run(WORKSPACE, "guardrails", JSON.stringify({ requireDualApproval: true, maxDailyBudgetDeltaPct: 30, blockBrandTermsWithoutReview: true }));
  set.run(WORKSPACE, "hiddenDefaults", JSON.stringify({ scannedAt: "2026-12-01T23:58:00Z", autoFixDrafts: 0 }));

  const rem = insert("INSERT INTO reminder VALUES (?,?,?,?,?,?,?,?)");
  rem.run("rem-daily", WORKSPACE, "daily", "每日 09:00 跨渠道巡检预警", "2026-12-03T01:00:00Z", 1, "站内 + 邮件", "2026-12-02T01:00:00Z");
  rem.run("rem-weekly", WORKSPACE, "weekly", "每周一 08:30 标准周报", "2026-12-07T00:30:00Z", 1, "站内", null);

  const fund = insert("INSERT INTO funding VALUES (?,?,?,?,?,?,?,?)");
  fund.run("fund-1", WORKSPACE, "topup", 15000, "USD", "对公电汇入账 · 附言 APEX-2026-11", "2026-11-02T03:20:00Z", 15000);
  fund.run("fund-2", WORKSPACE, "deduct", 1280.4, "USD", "11 月上半月 Google 消耗", "2026-11-16T00:00:00Z", 13719.6);
  fund.run("fund-3", WORKSPACE, "deduct", 1239.6, "USD", "11 月下半月跨渠道消耗", "2026-12-01T00:00:00Z", 12480);

  const use = insert("INSERT INTO usage VALUES (?,?,?,?,?,?,?)");
  use.run("us-1", WORKSPACE, "2026-12", "mcp_calls", 1840, "次", 5000);
  use.run("us-2", WORKSPACE, "2026-12", "connected_accounts", 6, "个", 10);
  use.run("us-3", WORKSPACE, "2026-12", "exports", 12, "次", 200);
  use.run("us-4", WORKSPACE, "2026-12", "seats", 2, "人", 3);

  const key = insert("INSERT INTO api_key VALUES (?,?,?,?,?,?,?,?,?,?)");
  key.run("key-live", WORKSPACE, "Codex · 只读工作密钥", "grav_live_7f2c", "sha256:demo-not-a-real-secret", "read:metrics,read:candidates,read:brief", "active", "2026-11-21T06:00:00Z", "2026-12-02T01:12:00Z", null);
  key.run("key-old", WORKSPACE, "Claude Desktop · 已轮换", "grav_live_31ab", "sha256:demo-rotated", "read:metrics", "revoked", "2026-10-30T02:00:00Z", "2026-11-21T05:58:00Z", "2026-11-21T06:00:00Z");

  const aud = insert("INSERT INTO audit VALUES (?,?,?,?,?,?,?)");
  aud.run("aud-1", "2026-11-29T02:14:00Z", "李明", "candidate.rejected", "candidate", "terms-meta-120210998-1", "拒绝否词：疑似品牌变体，已标记复核");
  aud.run("aud-2", "2026-11-30T09:41:00Z", "林夏", "draft.approved", "draft", "draft-seed-1", "批准暂停 2 个零转化广告组（预算 $96/日）");
  aud.run("aud-3", "2026-12-01T23:58:00Z", "系统", "hidden_defaults.scanned", "workspace", WORKSPACE, "12 项跨平台暗黑默认开关扫描完成，5 项高风险");
  aud.run("aud-4", "2026-12-02T01:12:00Z", "MCP · Codex", "mcp.metrics.summary", "api_key", "key-live", "warehouse_only 读取 6 个账户 7 天指标");

  const cand = insert("INSERT INTO candidate VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
  cand.run("c-terms-terms-goog-4829910021-1", "goog-4829910021", "terms", "terms-goog-4829910021-1", "否词候选 · free camping checklist pdf", "花费 $33.80 且转化为零，匹配类型 BROAD，品牌无关。", "high", "add_negative", "花费", 33.8, "USD", "open", "2026-12-01T23:59:00Z");
  cand.run("c-stock-products-goog-4829910021-1", "goog-4829910021", "products", "products-goog-4829910021-1", "库存为零 · Apex Summit 45L Pack", "报表库存 0 仍在投放，近 7 天花费 $92.70。", "high", "pause_entity", "花费", 92.7, "USD", "drafted", "2026-12-01T23:59:00Z");
  cand.run("c-issue-products-goog-4829910021-2", "goog-4829910021", "products", "products-goog-4829910021-2", "配置异常 · Apex Trail Runner GTX", "GTX 尺码缺货，落地页仍可购买。", "mid", "fix_setting", "花费", 74.3, "USD", "open", "2026-12-01T23:59:00Z");
  cand.run("c-cpa-meta-120210998", "meta-120210998", "creatives", "creatives-meta-120210998-0", "素材疲劳 · 短视频 30 秒搭帐篷", "CPA 由 $44.20 升至 $66.20（+49.8%），超过 30% 阈值。", "mid", "rotate_creative", "CPA", 66.2, "USD", "open", "2026-12-01T23:59:00Z");
  cand.run("c-zero-creatives-meta-120210998-2", "meta-120210998", "creatives", "creatives-meta-120210998-2", "零转化 · 静态图 节日礼盒", "花费 $61.20 且转化为零。", "high", "pause_entity", "花费", 61.2, "USD", "open", "2026-12-01T23:59:00Z");
  cand.run("c-zero-products-msft-339182-1", "msft-339182", "products", "products-msft-339182-1", "零转化 · Apex Summit 45L Pack", "花费 $38.60 且转化为零。", "high", "pause_entity", "花费", 38.6, "USD", "open", "2026-12-01T23:59:00Z");

  const dr = insert("INSERT INTO draft VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  dr.run("draft-seed-1", "c-stock-products-goog-4829910021-1", "goog-4829910021", "pause_entity", "campaign", "PMax | Core",
    "暂停「PMax | Core」内 2 个零转化商品组", JSON.stringify({ campaignId: "482-991-0021", groups: ["Summit 45L Pack", "Trail Runner GTX"], dailyBudget: 96 }),
    "库存为零仍在投放，且零转化。", "approved", JSON.stringify({ ok: true, checks: [{ label: "账户可读", ok: true, note: "google · 已连接" }, { label: "连接状态", ok: true, note: "connected · read" }, { label: "预算幅度合规", ok: true, note: "变更 0%，上限 30%" }] }),
    "林夏", "2026-11-30T09:20:00Z", "李明", "2026-11-30T09:41:00Z");
  dr.run("draft-seed-neg-1", "c-terms-terms-goog-4829910021-1", "goog-4829910021", "add_negative", "search_term", "terms-goog-4829910021-1",
    "否词 · free camping checklist pdf", JSON.stringify({ matchType: "EXACT", scope: "campaign", brandReviewed: true, term: "free camping checklist pdf" }),
    "花费 $33.80 且零转化，已复核非品牌词。", "approved", JSON.stringify({ ok: true, checks: [{ label: "账户可读", ok: true, note: "google · 已连接" }, { label: "连接状态", ok: true, note: "connected · read" }, { label: "品牌变体已复核", ok: true, note: "已确认非品牌词" }] }),
    "林夏", "2026-11-30T10:15:00Z", "李明", "2026-11-30T10:40:00Z");

  const act = insert("INSERT INTO action VALUES (?,?,?,?,?,?,?)");
  act.run("act-seed-1", "draft-seed-1", "queued", null, "", null, "");
  act.run("act-seed-2", "draft-seed-neg-1", "queued", null, "", null, "");
}

// 为新表或从旧库升级的工作区幂等补齐示例策略、预算、告警与历史变更。
if (!db.prepare("SELECT COUNT(*) n FROM account_strategy").get().n) {
  const ins = db.prepare("INSERT INTO account_strategy VALUES (?,?,?,?,?)");
  ins.run("goog-4829910021", 28, 3.6, 42, now);
  ins.run("meta-120210998", 38, 2.8, 45, now);
}
if (!db.prepare("SELECT COUNT(*) n FROM budget_plan").get().n) {
  const ins = db.prepare("INSERT INTO budget_plan VALUES (?,?,?,?,?,?,?)");
  ins.run("bud-goog-nov", WORKSPACE, "goog-4829910021", 9600, "2026-11-02", "2026-12-01", now);
  ins.run("bud-meta-nov", WORKSPACE, "meta-120210998", 7200, "2026-11-02", "2026-12-01", now);
}
if (!db.prepare("SELECT COUNT(*) n FROM alert_rule").get().n) {
  const ins = db.prepare("INSERT INTO alert_rule VALUES (?,?,?,?,?,?,?,?)");
  ins.run("alr-meta-roas", WORKSPACE, "meta-120210998", "roas", "lt", 3.0, 7, now);
  ins.run("alr-goog-spend", WORKSPACE, "goog-4829910021", "spend", "gt", 2600, 7, now);
}
if (!db.prepare("SELECT COUNT(*) n FROM change_log").get().n) {
  const ins = db.prepare("INSERT INTO change_log VALUES (?,?,?,?,?,?,?,?,?)");
  ins.run("chg-seed-1", WORKSPACE, "goog-4829910021", "2026-11-20", "出价", "下调非品牌泛词目标 CPA 上限至 $28", 7, null, now);
  ins.run("chg-seed-2", WORKSPACE, "meta-120210998", "2026-11-29", "素材", "上新轮播图 · 七天装备清单并缩减疲劳短视频预算", 7, null, now);
}
