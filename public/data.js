export const accounts = [
  { id: 'search-us', channel: 'google', name: '北美 · 搜索广告', base: 198, roas: 2.6, cost: 18 },
  { id: 'shop-us', channel: 'google', name: '北美 · 购物广告', base: 143, roas: 3.8, cost: 22 },
  { id: 'social-us', channel: 'meta', name: '北美 · 社媒拓客', base: 134, roas: 2.1, cost: 27 },
  { id: 'search-uk', channel: 'microsoft', name: '英国 · 搜索广告', base: 69, roas: 3.4, cost: 17 },
];

export const platform = { google: 'Google Ads', meta: 'Meta Ads', microsoft: 'Microsoft Ads', tiktok: 'TikTok Ads', amazon: 'Amazon Ads', linkedin: 'LinkedIn Ads', pinterest: 'Pinterest', criteo: 'Criteo', mediago: 'MediaGo' };
export const reportEnd = new Date('2026-12-01T00:00:00Z');
const rhythm = [0.82, 0.98, 0.88, 1.14, 0.96, 1.13, 1.08, 0.94, 1.24, 1.11, 1.05, 1.28, 1.18, 1.39];

export function dailyRows(days, offset, selected) {
  return Array.from({ length: days }, (_, index) => {
    const ago = days - 1 - index + offset;
    const date = new Date(reportEnd.getTime() - ago * 86_400_000).toISOString().slice(0, 10);
    return selected.reduce((row, account) => {
      const pulse = rhythm[(140 - ago) % rhythm.length];
      const spend = Math.round(account.base * pulse * (1.18 - ago / 260));
      const value = Math.round(spend * (account.roas + (pulse - 1) * 1.5));
      return { date, spend: row.spend + spend, value: row.value + value, conversions: row.conversions + Math.round(spend / account.cost) };
    }, { date, spend: 0, value: 0, conversions: 0 });
  });
}

export const analyses = {
  terms: {
    label: '搜索词分析', name: '搜索词', description: '定位花费较高却未转化的查询，保存需要复核的否词候选。',
    records: [
      ['free marker samples', 'search-us', 17.60, 0, 0], ['dual tip alcohol markers', 'search-us', 44.30, 8, 218.30],
      ['wholesale marker pens', 'search-us', 28.40, 5, 152.80], ['marker drawing ideas', 'search-us', 14.80, 0, 0],
      ['brand marker set', 'search-uk', 26.30, 5, 173.50], ['art pen bundle uk', 'search-uk', 18.70, 3, 96.20],
    ],
  },
  products: {
    label: '商品表现', name: '商品', description: '对照商品花费、转化和回报率，定位需要复核的商品。',
    records: [
      ['双头马克笔 48 色', 'shop-us', 57.10, 11, 272.80], ['便携绘画套装 24 色', 'shop-us', 33.40, 5, 112.60],
      ['水彩软头笔 36 色', 'shop-us', 24.60, 2, 45.70], ['白板笔 12 支装', 'shop-us', 15.60, 0, 0],
    ],
  },
  creatives: {
    label: '素材分析', name: '素材', description: '比较素材回报和转化成本，保存需要复盘的投放素材。',
    records: [
      ['短视频 · 快速上色', 'social-us', 42.40, 2, 61.40], ['短视频 · 色卡测试', 'social-us', 38.80, 7, 180.40],
      ['轮播图 · 创作前后', 'social-us', 21.50, 4, 81.20], ['图文 · 节日套装', 'social-us', 17.20, 0, 0],
    ],
  },
};

export const checklists = {
  daily: { label: '每日', items: ['核对昨天的账户花费和转化', '排查高花费无转化的搜索词', '检查异常商品和素材', '把待复核项加入优化待办'] },
  weekly: { label: '每周', items: ['比较本周和上周的广告回报', '盘点搜索词和素材待办', '按商品核对库存与毛利', '导出本期复盘报表'] },
  monthly: { label: '每月', items: ['对账广告花费和平台账单', '检查转化口径是否发生变化', '回顾跨渠道预算分布', '归档待办和下月关注事项'] },
};

export function analysisRows(page, days, selected, previous = false) {
  const ids = new Set(selected.map(account => account.id));
  const factor = days / 7;
  return analyses[page].records.flatMap(([name, account, spend, conversions, value], index) => ids.has(account) ? [{
    id: `${page}-${index}`, name, account, complete: true, spend: spend * factor * (previous && page === 'creatives' && index === 0 ? 0.7 : 1), conversions: Math.round(conversions * factor), value: value * factor,
  }] : []);
}
