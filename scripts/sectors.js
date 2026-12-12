// sectors.js — 업종·테마 상/하위 + 시장 폭 (상승/하락/보합 종목수).
// 소스: m.stock.naver.com 비공식 API (2026-12-12 실측):
//   /api/stocks/industry?page=1&pageSize=100 — 업종 79개 전체, 등락률 내림차순
//     (name, changeRate, riseCount/fallCount/steadyCount)
//   /api/stocks/theme?page=1&pageSize=100 — 테마 263개, 등락률 내림차순
//     (하위는 마지막 페이지에서 가져옴)
//   /api/stocks/up|down|marketValue/{KOSPI|KOSDAQ}?pageSize=1 — totalCount가
//     상승/하락/전체 상장 종목수 (ETF·ETN 포함, 네이버 집계 기준).
//     보합 = 전체 - 상승 - 하락.
// 실패한 부분은 빠지고, 전부 실패하면 null. 숫자를 지어내지 않습니다.
const NAVER_UA = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  Referer: 'https://m.stock.naver.com/',
  Accept: 'application/json',
};

async function getJson(url, timeoutMs) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: NAVER_UA, signal: c.signal });
    if (!r.ok) return null;
    return await r.json().catch(() => null);
  } catch { return null; } finally { clearTimeout(t); }
}

const group = (g) => {
  const changePct = Number(g?.changeRate);
  if (!g?.name || !isFinite(changePct)) return null;
  return {
    name: g.name,
    changePct: Math.round(changePct * 100) / 100,
    rise: g.riseCount ?? null,
    fall: g.fallCount ?? null,
    total: g.totalCount ?? null,
  };
};
const groupsOf = (d) => (Array.isArray(d?.groups) ? d.groups.map(group).filter(Boolean) : []);

// 업종 전체 목록(1페이지에 다 옴)에서 상/하위 5개씩.
async function fetchIndustry(timeoutMs) {
  const d = await getJson('https://m.stock.naver.com/api/stocks/industry?page=1&pageSize=100', timeoutMs);
  const all = groupsOf(d);
  if (all.length < 10) return null;
  return { top: all.slice(0, 5), bottom: all.slice(-5).reverse(), count: d.totalCount ?? all.length };
}

// 테마는 263개라 상위는 1페이지, 하위는 마지막 페이지에서.
async function fetchTheme(timeoutMs) {
  const first = await getJson('https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=100', timeoutMs);
  const top = groupsOf(first).slice(0, 5);
  if (!top.length) return null;
  const total = first.totalCount ?? null;
  let bottom = [];
  if (total && total > 100) {
    const lastPage = Math.ceil(total / 100);
    const last = await getJson(`https://m.stock.naver.com/api/stocks/theme?page=${lastPage}&pageSize=100`, timeoutMs);
    bottom = groupsOf(last).slice(-5).reverse();
  }
  return { top, bottom, count: total };
}

// 시장 폭: 상승/하락/전체 totalCount 3개를 받아 보합을 계산.
async function fetchBreadth(market, timeoutMs) {
  const counts = await Promise.all(['up', 'down', 'marketValue'].map(async (t) => {
    const d = await getJson(`https://m.stock.naver.com/api/stocks/${t}/${market}?page=1&pageSize=1`, timeoutMs);
    return typeof d?.totalCount === 'number' ? d.totalCount : null;
  }));
  const [up, down, total] = counts;
  if (up == null || down == null || total == null || total < up + down) return null;
  return { up, down, flat: total - up - down, total };
}

async function fetchSectors({ timeoutMs = 6000 } = {}) {
  if (process.env.NAVER_DISABLE === '1') return null;
  const [industry, theme, kospi, kosdaq] = await Promise.all([
    fetchIndustry(timeoutMs).catch(() => null),
    fetchTheme(timeoutMs).catch(() => null),
    fetchBreadth('KOSPI', timeoutMs).catch(() => null),
    fetchBreadth('KOSDAQ', timeoutMs).catch(() => null),
  ]);
  if (!industry && !theme && !kospi && !kosdaq) {
    console.log('sectors: no data');
    return null;
  }
  const out = {
    industry,
    theme,
    breadth: (kospi || kosdaq) ? { kospi, kosdaq } : null,
    source: '네이버 증권',
    note: '업종·테마 등락률은 구성 종목 평균 기준, 시장 폭은 ETF·ETN을 포함한 상장 종목수 기준이에요.',
  };
  console.log(`sectors: industry ${industry ? industry.top.length + '+' + industry.bottom.length : 0}, theme ${theme ? theme.top.length + '+' + theme.bottom.length : 0}, breadth kospi ${kospi ? `${kospi.up}/${kospi.down}/${kospi.flat}` : '-'} kosdaq ${kosdaq ? `${kosdaq.up}/${kosdaq.down}/${kosdaq.flat}` : '-'}`);
  return out;
}

module.exports = { fetchSectors };
