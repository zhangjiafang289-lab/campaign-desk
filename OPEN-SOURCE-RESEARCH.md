# GravityAds 开源来源核查

核查日期为 2026-12-02。结论是公开证据支持门户使用 Next.js 和 Turbopack，尚未找到可下载的工作台源代码，也没有证据把巡检规则、素材分析、草稿审批和批量创编归因到具体开源仓库。

## 已核实的来源

| 对象 | 证据 | 置信度 |
| --- | --- | --- |
| Next.js 和 Turbopack | 门户公开文档 HTML 引用 `/_next/static/chunks/`，其中包含 `turbopack-2u1d16houkiyo.js`。能识别前端框架及构建工具。 | 高，直接读取交付资源的路径。[门户文档](https://portal.gravityads.dev/zh/docs) · [Next.js 源码和许可](https://github.com/vercel/next.js) |
| GitHub 上的同名仓库 | `GravityAds/GravityAds` 为 MIT，GitHub Contents API 仅列出 `LICENSE` 和 `README.md`。README 12 字节，提交列表仅有初始提交。没有能运行的产品代码，也没有证据将账户归属与 Global Gravity 关联。 | 高，GitHub API 与公开仓库可交叉复核。[同名仓库](https://github.com/GravityAds/GravityAds) · [目录 API](https://api.github.com/repos/GravityAds/GravityAds/contents) |
| 对外 GravityAds MCP | 官方 Registry 查询成功，`ai.getgravityads/gravityads-mcp` 的 `repository` 字段未提供内容，传输为上游远程 HTTPS，要求已授权的只读密钥。公开 GitHub API 查询 `getgravityads`、`getgravityads/gravityads-mcp` 和 `getgravityads/gravityads-optimizer` 均返回 404。GitHub 公共仓库搜索对后两个名称返回 0。 | 高，结论限于官方注册和公开 GitHub 可见性。[官方注册记录](https://registry.modelcontextprotocol.io/v0.1/servers?search=gravityads) · [供应商开发文档](https://portal.gravityads.dev/zh/docs) |
| 公开 API 和业务逻辑 | OpenAPI 0.3.0 成功读取，包含 225 个路径，可见工作台、简报、周报、候选预检、提醒规则和审批发布接口签名。契约可指导本地设计，供应商实现、阈值、数据和审批状态细节仍未知。 | 高，直接获取接口契约。[官方 OpenAPI](https://api.gravityads.dev/openapi.json) · [供应商 Ads Quant Engine 方法](https://getgravityads.ai/methodology/ads-quant-engine) |
| 公开手册包和优化 Skill | 已下载官方只读手册 ZIP 并列目录，共 10 个 Markdown 和 JSON 文件，包含配置和合成报告示例。SHA-256 为 `91AFB7BD5A623E2B63E1BBB6BF5BA07ADC04E7C498BA3D0894F5B3D06BB8473B`。文档另提到 `gravityads-optimizer-1.0.1.zip` 及 T01–T17 工作流程，公开页面仅见其文件名，获取和授权仍未验证。 | 手册高，Skill 内容未验证。[只读手册 ZIP](https://portal.gravityads.dev/learning/readonly-review/gravityads-readonly-guide.zip) · [优化 Skill 说明](https://portal.gravityads.dev/zh/docs) |

## 本地可用的独立组件

- Google 官方 `googleads/google-ads-mcp` 为 Apache-2.0，可本机运行并支持 GAQL 查询、账号发现和字段元数据。适合 Google Ads 数据接入验证。工作台、巡检规则、跨平台审批仍需本地实现。置信度高，有官方仓库与许可，真实账户接入仍需验证。[官方仓库](https://github.com/googleads/google-ads-mcp)
- Meta Business SDK 和 Microsoft Bing Ads Python SDK 可分别封装 Marketing API 和 Microsoft Advertising API。GravityAds 文档引用了 Meta SDK 的 Ads Insights 字段源文件，明确描述使用平台 API。技术文档引用不足以确认其服务端采用了对应 SDK。置信度高，SDK 的用途已确认，GravityAds 的依赖清单未知。[Meta SDK](https://github.com/facebook/facebook-python-business-sdk) · [Microsoft SDK](https://github.com/BingAds/BingAds-Python-SDK) · [GravityAds 接入文档](https://portal.gravityads.dev/zh/docs)
- Airbyte 有广告数据连接器，适合多平台批量采集和入库。第三方 MCP 如 `RoyAzran/mcp-ads` 也公开了多平台工具。两者可作独立候选，均无已核验的 GravityAds 依赖关系。置信度高于「可作为候选」，实际账户、字段和许可适配仍需按连接器验证。[Airbyte Google Ads 连接器](https://github.com/airbytehq/airbyte/blob/master/docs/integrations/sources/google-ads.md) · [mcp-ads](https://github.com/RoyAzran/mcp-ads)

```mermaid
flowchart LR
  A[平台导出或官方接入] --> B[本地标准化与来源记录]
  B --> C[账户指标与明细]
  C --> D[巡检与规则候选]
  D --> E[待办与草稿复核]
  E --> F[导出报表]
```

目前可依据授权界面和公开契约做同类工作流。选用独立实现的置信度高，因为公开仓库和远程端点均未交付可部署的产品主体。若随后拿到明确允许复用的原始仓库、依赖清单或优化 Skill 的许可，应重新核对可复用的模块、规则和部署方式。只要尚未把同口径真实数据与同一参考账户对跑，本地规则与 GravityAds 的输出一致性就未验证。
