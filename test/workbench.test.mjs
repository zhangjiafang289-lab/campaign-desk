import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { platformMeta } from "../server/rules.mjs";
import {
  breakEvenRoas, budgetPacing, bulkRows, evaluateAlert, freshness, isoDate, naturalPeriod,
  ngrams, normalizeAlert, normalizeBudget, normalizeChange, normalizeImport, normalizeRules,
  normalizeStrategy, observeChange, opportunities, reportWindow, sums,
} from "../public/logic.js";

const fixture = await readFile(new URL("../examples/synthetic-report.csv", import.meta.url), "utf8");
const rows = normalizeImport(fixture, platformMeta);

test("an explicitly requested final day stays in the window when its report is missing", () => {
  const period = reportWindow(new Date("2026-11-30T00:00:00Z"), 7, { start: "2026-11-29", end: "2026-12-01" });
  assert.equal(period.days, 3);
  assert.equal(isoDate(period.end), "2026-12-01");
  assert.throws(() => reportWindow(null, 7, { start: "2026-02-29", end: "2026-03-01" }), /有效/);
  assert.throws(() => reportWindow(null, 7, { start: "2026-01-01", end: "2027-02-01" }), /366/);
  const observed = rows.filter(row => row.dimension === "account" && row.date >= period.start);
  assert.equal(observed.length, 2);
  const agg = sums(observed);
  assert.equal(agg.spend, 220);
  assert.equal(agg.value, 610);
  assert.equal(agg.conversions, 11);
  assert.equal(agg.roas, 610 / 220);
});

test("CSV preserves quoted names and unknown conversions, and rejects duplicate keys", () => {
  assert.equal(rows.find(row => row.dimension === "terms").name, "sample, no purchase");
  const creative = rows.find(row => row.dimension === "creatives");
  assert.equal(creative.conversions, null);
  assert.equal(sums([creative]).roas, null);
  assert.throws(() => normalizeImport(`${fixture.trim()}\n${fixture.trim().split("\n").at(-1)}`, platformMeta), /重复/);
});

test("rule settings and per-account strategy affect findings and flag below-break-even ROAS", () => {
  const terms = rows.filter(row => row.dimension === "terms");
  assert.equal(opportunities("terms", terms).length, 1);
  const stricter = normalizeRules({ zeroConversionSpend: 40, productSpend: 50, productRoas: 3, creativeIncrease: 30 });
  assert.equal(opportunities("terms", terms, [], stricter).length, 0);
  const [finding] = opportunities("products", rows.filter(row => row.dimension === "products"));
  assert.match(finding.reason, /404.*库存为零.*ROAS/);

  const strategy = normalizeStrategy({ targetCpa: "15", targetRoas: "4.5", margin: "40" });
  assert.equal(breakEvenRoas(strategy.margin), 2.5);
  const losingProduct = [{ id: "p1", account: "acc-1", name: "Low margin pen", spend: 30, conversions: 2, value: 60 }];
  const lossFinding = opportunities("products", losingProduct, [], undefined, () => strategy);
  assert.equal(lossFinding.length, 1);
  assert.match(lossFinding[0].reason, /低于盈亏平衡 2\.50 倍/);
});

test("creative changes require complete periods and a valid prior cost", () => {
  const current = [{ id: "x", complete: true, spend: 40, conversions: 2 }];
  const baseline = { id: "x", complete: true, spend: 20, conversions: 2 };
  assert.equal(opportunities("creatives", current, [baseline]).length, 1);
  assert.equal(opportunities("creatives", current, [{ ...baseline, complete: false }]).length, 0);
  assert.equal(opportunities("creatives", current, [{ ...baseline, spend: 0 }]).length, 0);
});

test("search-term ngrams, freshness, alerts, budgets, change observation, natural periods and bulk exports stay honest", () => {
  const sample = [
    { id: "1", date: "2026-11-25", account: "a", name: "free marker samples", spend: 18, conversions: 0, value: 0 },
    { id: "2", date: "2026-11-26", account: "a", name: "free drawing samples", spend: 14, conversions: 0, value: 0 },
    { id: "3", date: "2026-11-30", account: "a", name: "free gift pen", spend: 20, conversions: 0, value: 0 },
  ];
  assert.equal(ngrams(sample, { minN: 1, maxN: 2, targetCpa: 25 }).find(i => i.gram === "free").spend, 52);
  assert.equal(ngrams(sample, { minN: 1, maxN: 2, targetCpa: 25, conversionLagDays: 2, anchor: "2026-11-30" }).find(i => i.gram === "free").spend, 32);

  const fresh = freshness(["2026-11-28", "2026-11-30"], "2026-11-28", "2026-12-01");
  assert.equal(fresh.status, "stale");
  assert.deepEqual(fresh.missing, ["2026-11-29", "2026-12-01"]);

  const rule = normalizeAlert({ account: "all", metric: "roas", comparator: "lt", threshold: "2.5", days: "7" });
  assert.equal(evaluateAlert(rule, { spend: 100, value: 200, conversions: 4, roas: 2 }, false).state, "unknown");
  assert.equal(evaluateAlert(rule, { spend: 100, value: 200, conversions: 4, roas: 2 }, true).state, "triggered");

  const plan = normalizeBudget({ account: "all", amount: "1000", start: "2026-11-01", end: "2026-11-10" });
  assert.equal(budgetPacing(plan, [{ date: "2026-11-01", spend: 130, complete: false }], "2026-11-05").projected, null);

  const change = normalizeChange({ account: "search-us", date: "2026-11-20", kind: "出价", description: "上调品牌词目标 ROAS", window: "3" });
  const obs = observeChange(
    [{ date: "2026-11-17", spend: 100, value: 200, conversions: 5, complete: true }, { date: "2026-11-18", spend: 100, value: 200, conversions: 5, complete: true }, { date: "2026-11-19", spend: 100, value: 200, conversions: 5, complete: true }],
    [{ date: "2026-11-20", spend: 100, value: 300, conversions: 6, complete: true }, { date: "2026-11-21", spend: 100, value: 300, conversions: 6, complete: true }, { date: "2026-11-22", spend: 100, value: 300, conversions: 6, complete: true }],
    change.window,
    "2026-11-30",
  );
  assert.equal(obs.status, "ready");
  assert.ok(Math.abs(obs.delta("roas") - 0.5) < 1e-9);

  assert.deepEqual(naturalPeriod("week", "2026-12-01"), { kind: "week", start: "2026-11-23", end: "2026-11-29", prevStart: "2026-11-16", prevEnd: "2026-11-22" });
  assert.deepEqual(bulkRows("google", [{ keyword: "free sample", match: "exact" }], "US - Search")[1], ["US - Search", "free sample", "Campaign negative exact"]);
  assert.deepEqual(bulkRows("amazon", [{ keyword: "free sample", match: "phrase" }], "CMP-99")[1], ["Sponsored Products", "Campaign Negative Keyword", "Create", "CMP-99", "", "free sample", "negativePhrase", "enabled"]);
});

test("replica server enforces dual approval, preserves null imports, serves ngrams/briefs/bulk CSV and persists across restarts", { timeout: 20000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "campaign-desk-replica-test-"));
  let server;
  const stop = async () => {
    if (!server || server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, "exit");
    server.kill();
    await exited;
  };
  const start = async () => {
    server = spawn(process.execPath, [fileURLToPath(new URL("../serve.mjs", import.meta.url)), "0"], {
      env: { ...process.env, AD_WORKBENCH_DATA_DIR: directory },
    });
    server.stdout.setEncoding("utf8");
    let output = "";
    for await (const chunk of server.stdout) {
      output += chunk;
      const match = output.match(/(http:\/\/127\.0\.0\.1:\d+)\/zh\/workbench/);
      if (match) return match[1];
    }
    throw new Error(`Server did not announce an address: ${output}`);
  };

  try {
    const origin = await start();
    const htmlRes = await fetch(`${origin}/zh/workbench`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /优化师工作台/);

    const boot = await (await fetch(`${origin}/api/bootstrap`)).json();
    assert.equal(boot.accounts.length, 6);
    assert.equal(boot.health.summary.total, 12);
    // Pinterest 过期连接应真实呈现 3 天滞后
    const pinFresh = boot.freshness.find(f => f.account_id === "pin-991");
    assert.equal(pinFresh.lag_days, 3);

    // 搜索词明细与 N-gram 词根聚合均不为空
    const terms = await (await fetch(`${origin}/api/dimensions?kind=terms`)).json();
    assert.ok(terms.length >= 9);
    const ng = await (await fetch(`${origin}/api/ngrams?account=goog-4829910021&max_n=2`)).json();
    assert.ok(ng.items.some(item => item.gram === "free" && item.waste));

    // 导入合成 CSV 后，未知转化保持为 null（不当零算）
    const imp = await (await fetch(`${origin}/api/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv: fixture }),
    })).json();
    assert.equal(imp.imported, 8);
    const importedCreatives = await (await fetch(`${origin}/api/dimensions?kind=creatives&account=google-import-Synthetic20Google20Account`)).json();
    assert.equal(importedCreatives[0].conversions, null);

    // 创建词组否词草稿 -> 自审 409 拦截 -> 切换李明批准 -> 沙箱写回 -> 真实观察 -> 批量格式导出
    const created = await (await fetch(`${origin}/api/drafts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Actor": encodeURIComponent("林夏") },
      body: JSON.stringify({
        account_id: "goog-4829910021",
        action_type: "add_negative",
        entity_type: "ngram_phrase",
        entity_id: "ngram:free",
        summary: "词组否词 · free",
        reason: "测试词组否词",
        payload: { matchType: "PHRASE", scope: "campaign", brandReviewed: true, term: "free" },
      }),
    })).json();
    assert.equal(created.preflight.ok, true);

    const selfApprove = await fetch(`${origin}/api/drafts/${created.draft.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Actor": encodeURIComponent("林夏") },
      body: JSON.stringify({}),
    });
    assert.equal(selfApprove.status, 409);

    const peerApprove = await (await fetch(`${origin}/api/drafts/${created.draft.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approver: "李明" }),
    })).json();
    assert.ok(peerApprove.actionId);

    const execOut = await (await fetch(`${origin}/api/actions/${peerApprove.actionId}/execute`, { method: "POST" })).json();
    assert.equal(execOut.result.receipt.simulated, true);

    const obsOut = await (await fetch(`${origin}/api/actions/${peerApprove.actionId}/observe`, { method: "POST" })).json();
    // 生效日为数据末日 2026-12-01，生效后只有 1/3 天记录，不应伪造涨跌幅
    assert.equal(obsOut.observation.spendDeltaPct, null);

    const googleCsv = await (await fetch(`${origin}/api/export?kind=google-negatives&campaign=ApexSearch`)).text();
    assert.match(googleCsv, /"ApexSearch","free","Campaign negative phrase"/);
    const amazonCsv = await (await fetch(`${origin}/api/export?kind=amazon-negatives&campaign=CMP1`)).text();
    assert.match(amazonCsv, /"Sponsored Products","Campaign Negative Keyword","Create","CMP1","","free","negativePhrase","enabled"/);

    const briefHtml = await (await fetch(`${origin}/api/brief?kind=week&anchor=2026-12-01&format=html`)).text();
    assert.match(briefHtml, /自然周优化简报/);

    // 保存策略并重启服务验证持久化
    await fetch(`${origin}/api/strategies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account_id: "tiktok-7712", targetCpa: 22, targetRoas: 2.9, margin: 50 }),
    });
    await stop();
    const second = await start();
    const bootAfter = await (await fetch(`${second}/api/bootstrap`)).json();
    const tiktokStrat = bootAfter.strategies.find(s => s.account_id === "tiktok-7712");
    assert.equal(tiktokStrat.target_cpa, 22);
    assert.equal(tiktokStrat.break_even_roas, 2);
  } finally {
    await stop();
    await rm(directory, { recursive: true, force: true });
  }
});
