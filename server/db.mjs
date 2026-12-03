import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const dataDir = process.env.AD_WORKBENCH_DATA_DIR ?? fileURLToPath(new URL("../local-data/", import.meta.url));
mkdirSync(dataDir, { recursive: true });
export const db = new DatabaseSync(join(dataDir, "workbench.sqlite"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS workspace (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL, plan TEXT NOT NULL,
  tagline TEXT NOT NULL, timezone TEXT NOT NULL, currency TEXT NOT NULL,
  attribution_window TEXT NOT NULL, default_page TEXT NOT NULL, brand TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS member (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ad_account (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, platform TEXT NOT NULL, name TEXT NOT NULL,
  external_id TEXT NOT NULL, timezone TEXT NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL,
  daily_cap REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS connection (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, platform TEXT NOT NULL, label TEXT NOT NULL,
  scopes TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, connected_at TEXT NOT NULL,
  expires_at TEXT, last_sync_at TEXT, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS metric (
  account_id TEXT NOT NULL, date TEXT NOT NULL, impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0,
  spend REAL NOT NULL, conversions REAL, value REAL, PRIMARY KEY (account_id, date));
CREATE TABLE IF NOT EXISTS dim_row (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
  campaign TEXT NOT NULL, spend REAL NOT NULL, clicks INTEGER NOT NULL DEFAULT 0, conversions REAL,
  value REAL, http_status TEXT NOT NULL DEFAULT '', stock TEXT NOT NULL DEFAULT '',
  issue TEXT NOT NULL DEFAULT '', flagged TEXT NOT NULL DEFAULT '', row_date TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS candidate (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL, kind TEXT NOT NULL, ref_id TEXT NOT NULL,
  title TEXT NOT NULL, evidence TEXT NOT NULL, severity TEXT NOT NULL, action_type TEXT NOT NULL,
  metric_label TEXT NOT NULL, metric_value REAL, metric_unit TEXT NOT NULL, status TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS draft (
  id TEXT PRIMARY KEY, candidate_id TEXT, account_id TEXT NOT NULL, action_type TEXT NOT NULL,
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT NOT NULL,
  reason TEXT NOT NULL, status TEXT NOT NULL, preflight TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, approved_by TEXT, approved_at TEXT);
CREATE TABLE IF NOT EXISTS action (
  id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, status TEXT NOT NULL, executed_at TEXT,
  result TEXT NOT NULL DEFAULT '', observed_at TEXT, observation TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  object_type TEXT NOT NULL, object_id TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS api_key (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, prefix TEXT NOT NULL,
  secret TEXT NOT NULL, scopes TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
  last_used_at TEXT, rotated_at TEXT);
CREATE TABLE IF NOT EXISTS setting (
  workspace_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (workspace_id, key));
CREATE TABLE IF NOT EXISTS reminder (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, cadence TEXT NOT NULL, label TEXT NOT NULL,
  next_at TEXT NOT NULL, enabled INTEGER NOT NULL, channel TEXT NOT NULL, last_fired_at TEXT);
CREATE TABLE IF NOT EXISTS funding (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL,
  currency TEXT NOT NULL, note TEXT NOT NULL, at TEXT NOT NULL, balance_after REAL NOT NULL);
CREATE TABLE IF NOT EXISTS usage (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, month TEXT NOT NULL, metric TEXT NOT NULL,
  quantity REAL NOT NULL, unit TEXT NOT NULL, quota REAL NOT NULL);
CREATE TABLE IF NOT EXISTS account_strategy (
  account_id TEXT PRIMARY KEY, target_cpa REAL, target_roas REAL, margin REAL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alert_rule (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, account_id TEXT NOT NULL,
  metric TEXT NOT NULL, comparator TEXT NOT NULL, threshold REAL NOT NULL, days INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS budget_plan (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, account_id TEXT NOT NULL,
  amount REAL NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS change_log (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, account_id TEXT NOT NULL,
  effective_date TEXT NOT NULL, kind TEXT NOT NULL, description TEXT NOT NULL,
  window_days INTEGER NOT NULL, action_id TEXT, created_at TEXT NOT NULL);
`);

// 平滑升级已有本地库：修正 search_terms 历史命名、补 row_date 列、解除 conversions/value 的 NOT NULL 约束以保留未知缺失值。
const dimCols = db.prepare("PRAGMA table_info(dim_row)").all();
if (!dimCols.some(col => col.name === "row_date")) {
  db.exec("ALTER TABLE dim_row ADD COLUMN row_date TEXT NOT NULL DEFAULT ''");
}
if (dimCols.some(col => (col.name === "conversions" || col.name === "value") && col.notnull === 1)) {
  db.exec(`
    BEGIN;
    CREATE TABLE dim_row_new (
      id TEXT PRIMARY KEY, account_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
      campaign TEXT NOT NULL, spend REAL NOT NULL, clicks INTEGER NOT NULL DEFAULT 0, conversions REAL,
      value REAL, http_status TEXT NOT NULL DEFAULT '', stock TEXT NOT NULL DEFAULT '',
      issue TEXT NOT NULL DEFAULT '', flagged TEXT NOT NULL DEFAULT '', row_date TEXT NOT NULL DEFAULT '');
    INSERT INTO dim_row_new SELECT id, account_id, kind, name, campaign, spend, clicks, conversions, value, http_status, stock, issue, flagged, row_date FROM dim_row;
    DROP TABLE dim_row;
    ALTER TABLE dim_row_new RENAME TO dim_row;
    COMMIT;
  `);
}
const metricCols = db.prepare("PRAGMA table_info(metric)").all();
if (metricCols.some(col => (col.name === "conversions" || col.name === "value") && col.notnull === 1)) {
  db.exec(`
    BEGIN;
    CREATE TABLE metric_new (
      account_id TEXT NOT NULL, date TEXT NOT NULL, impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0,
      spend REAL NOT NULL, conversions REAL, value REAL, PRIMARY KEY (account_id, date));
    INSERT INTO metric_new SELECT account_id, date, impressions, clicks, spend, conversions, value FROM metric;
    DROP TABLE metric;
    ALTER TABLE metric_new RENAME TO metric;
    COMMIT;
  `);
}
db.exec("UPDATE dim_row SET kind = 'terms' WHERE kind = 'search_terms'");

export const q = {
  all: (sql, ...args) => db.prepare(sql).all(...args),
  one: (sql, ...args) => db.prepare(sql).get(...args),
  run: (sql, ...args) => db.prepare(sql).run(...args),
};
