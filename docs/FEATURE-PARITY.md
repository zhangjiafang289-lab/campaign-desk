# 功能对照与架构说明 · 原站 vs 本地整合版

对照基准：`portal.gravityads.dev/zh/workbench` 公开界面结构、`portal.gravityads.dev/zh/docs` 工具文档及 `api.gravityads.dev/openapi.json`（0.3.0）公开接口契约。

## 系统模块关系图

```mermaid
flowchart TD
  subgraph Server["Node.js 24 本地服务端 (零外部依赖)"]
    S1["serve.mjs · HTTP 与静态资源入口"]
    S2["server/db.mjs · SQLite 建表与旧库无损自愈迁移"]
    S3["server/seed.mjs · 6 账户跨平台种子 (含过期滞后样本)"]
    S4["server/rules.mjs · 12 项默认开关体检 / 巡检 / 预检"]
    S5["server/api.mjs · REST 接口 / 简报渲染 / 批量导出"]
  end
  subgraph Shared["前后端共享纯算法层"]
    L1["public/logic.js · CSV 校验 / N-gram / 盈亏线 / 预算 Pacing / 告警 / 变更观测 / 自然周期"]
  end
  subgraph Client["原生 ES Module 控制台界面"]
    C1["public/index.html · 语义化框架与原生 dialog 模态框"]
    C2["public/styles.css · WCAG AA 高对比色板与三宽响应式布局"]
    C3["public/app.js · 五组 9 页路由 + 工作台 7 视图状态机"]
  end
  S1 --> S5
  S5 --> S2
  S5 --> S3
  S5 --> S4
  S4 --> L1
  S5 --> L1
  C3 --> L1
  C3 --> S5
```

## 已实现能力对照表（本地可测）

| 原站公开能力 / OpenAPI 路径 | 本地整合实现 | 所在视图 |
| --- | --- | --- |
| 五组侧栏导航、工作区上下文与默认首页 | 完整五组 9 页、当前操作成员标识、默认首页切换 | 全局框架 |
| 跨渠道指标与日期窗口 (`/workbench/overview`) | 渠道/账户/7–90 天 + **自定义起止日期区间**；覆盖不足禁算环比 | `#/overview`、`#/workbench` |
| 账户独立策略目标 (`/tenant/accounts/{id}/strategy-context`) | **逐账户目标 CPA、目标 ROAS、毛利率与盈亏平衡 ROAS**，巡检优先采用账户目标并标记亏损项 | `#/workbench`、`#/settings`、`#/accounts` |
| 预算计划与消耗进度 (`/workflow/save_budget_plan`) | **周期预算总额与起止日管理**，计算已过天数、消耗进度比、预计期末（缺日不外推）与剩余日均可用 | `#/overview` |
| 12 项暗黑默认开关体检 (`/guardrail/dark-patterns/audit`) | 跨 5 平台 12 项开关状态、风险分级、日预算敞口估算与一键生成全量修复草稿 | `#/workbench`（今日巡检） |
| 搜索词 N-gram 浪费聚合 (`/search-terms/ngram`) | **1–3 词词根拆分聚合**、0–3 天转化延迟剔除、按目标 CPA 判定浪费并原地生成词组否词草稿 | `#/workbench/terms` |
| 着陆页 404 / 零库存 / 素材疲劳筛查 | 404/410、库存为 0、配置异常、零转化高花费、CPA 抬升候选与多证据保留 | `#/workbench` 各明细标签 |
| 候选预检与双人审批 (`/candidate-preflight`, `/controlled-action/*`) | 5 项前置预检、创建人 ≠ 审批人服务端强制 409 拦截、连续入队不打断盯盘 | `#/review` |
| 变更日志与前后窗口观察 (`/optimization-history`, `/observe`) | 沙箱写回自动记入变更日志 + 手工登记，**读取生效日前后 3/7/14 天真实日报计算涨跌** | `#/review` |
| 平台批量上传导出 (`/amazon/keyword-harvester`) | 已批准否词一键导出 **Google Ads Editor CSV** 与 **Amazon Bulksheets 2.0 CSV**（含公式注入防护） | `#/review` |
| 自然日/周/月简报 (`/optimizer-daily-brief`, `/optimizer-weekly-plan`) | 自动对齐最近完整自然日、自然周（周一至周日）、自然月，**支持下载可打印独立 HTML 简报** | `#/workbench/reports` |
| 自定义指标告警 (`/tenant/optimizer-alert-rules`) | 按账户与 1/7/14/30 天窗口配置花费/价值/转化/ROAS/CPA 告警，顶栏实时徽章提示 | `#/workbench/reports` |
| 数据新鲜度与 CSV 导入 (`/data-freshness-check`) | 逐账户末日、滞后天数、**近 14 天具体缺失日期**；CSV 空白转化/价值严格存为 `NULL` | `#/accounts`、`#/workbench` |
| AI 连接器与密钥治理 (`/tenant/api-keys`, `/mcp`) | 密钥创建/轮换/撤销（含防误触确认弹窗）、一次性明文展示、`warehouse_only` 只读测试结果持久回显 | `#/connectors` |
| 企业预付美金户与用量账单 (`/billing/*`, `/tenant/usage`) | 预付余额、充值/抵扣流水、月度配额进度条与审计留痕 | `#/funding`、`#/billing` |

## 网页设计三道审核记录（2026-12-02）

- **Taste 视觉审查**：`lint.mjs` 源码静态检查 `0 FAIL, 0 WARN`；`inspect.mjs` 在 `1440 / 768 / 390px` 实测零横向溢出、正文基准 `16px / 1.55`。针对营销落地页的摄影配图、视频循环与滚动视差规则按控制台（Operate 模式）豁免适用性记录，保持盯盘高信噪比。渲染证据归档于 `docs/evidence/`。
- **Impeccable 独立设计评审（Critique）**：独立子代理初评 `30/40 (Good)`，指出的单条建草稿强跳打断心流、删除/轮换缺少二次确认、KPI 缺日 `-` 缺少就地解释、原生焦点锁定等 P1/P2 项已全部在源码修复并复验。
- **Impeccable 技术审计（Audit）**：`impeccable detect --json` 输出 `[]`（0 违例）；全站控件满足 `>= 44px` 触控高度、色彩对比度满足 WCAG AA `>= 4.5:1`、模态框采用原生 `<dialog>` 锁定焦点环、`role="tablist"` 支持键盘左右方向键导航，并具备 `prefers-reduced-motion` 无障碍回退。
