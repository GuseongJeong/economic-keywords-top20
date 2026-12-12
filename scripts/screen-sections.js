// screen-sections.js — '저점 근접 · 반등 관찰'(국장/미장)과
// '장기 가치 관찰' 섹션. AI 픽이 아니라 공개된 숫자로 거르는 규칙
// 스크리닝입니다. 점수 공식은 아래 함수와 화면의 '이렇게 골랐어요'
// 문구에 그대로 공개합니다. 저점 근접·저평가는 추가 하락 가능성을
// 배제하지 않으며, 상승 보장이나 투자 권유가 아닙니다.
//
// 데이터 (2026-12-12 실측, 네이버 비공식 내부 API):
//   국내: m.stock.naver.com/api/stock/{code}/integration
//     totalInfos에 52주 최고/최저·PER·PBR·배당수익률,
//     dealTrendInfos(최근 5일)에 외국인/기관/개인 순매수 수량과
//     일별 거래량이 들어 있습니다.
//   해외: api.stock.naver.com/stock/{로이터코드}/basic
//     stockItemTotalInfos에 같은 지표가 들어 있습니다
//     (us-marketcap.js가 시총과 함께 가져옵니다).
// 실패한 종목은 후보에서 빠집니다 — 없는 숫자는 만들지 않습니다.
const NAVER_UA = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  Referer: 'https://m.stock.naver.com/',
  Accept: 'application/json',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// '380,000' / '5.64배' / '3.16%' / '-5,066,851' -> number, 'N/A' -> null
const parseNum = (v) => {
  if (v == null) return null;
  const n = Number(String(v).replace(/,/g, '').replace(/배|%|원/g, '').trim());
  return isFinite(n) ? n : null;
};

// totalInfos/stockItemTotalInfos 배열에서 지표 뽑기 (국내·해외 공통 형식)
function metricsFromInfos(infos) {
  const by = {};
  for (const i of infos || []) if (i?.code) by[i.code] = i;
  return {
    high52: parseNum(by.highPriceOf52Weeks?.value),
    low52: parseNum(by.lowPriceOf52Weeks?.value),
    per: parseNum(by.per?.value),
    pbr: parseNum(by.pbr?.value),
    dividendYield: parseNum(by.dividendYieldRatio?.value),
    perAsOf: by.per?.valueDesc || by.per?.keyDesc || null,
  };
}

async function fetchKrFundamental(symbol, timeoutMs) {
  const code6 = symbol.replace(/\.(KS|KQ)$/, '');
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(`https://m.stock.naver.com/api/stock/${code6}/integration`, { headers: NAVER_UA, signal: c.signal });
    if (!r.ok) return null;
    const d = await r.json().catch(() => null);
    if (!d?.totalInfos) return null;
    const m = metricsFromInfos(d.totalInfos);
    const trend = Array.isArray(d.dealTrendInfos) ? d.dealTrendInfos : [];
    const latest = trend[0] || null;
    const close = parseNum(latest?.closePrice);
    const fq = parseNum(latest?.foreignerPureBuyQuant);
    const oq = parseNum(latest?.organPureBuyQuant);
    // 거래량 배수: 최근 거래일 / 그 이전 거래일 평균 (같은 출처끼리 비교)
    const vols = trend.map((x) => parseNum(x.accumulatedTradingVolume)).filter((v) => v > 0);
    const volRatio = vols.length >= 3
      ? round2(vols[0] / (vols.slice(1).reduce((a, b) => a + b, 0) / (vols.length - 1)))
      : null;
    return {
      ...m,
      volRatio,
      flow: latest && fq != null && oq != null ? {
        date: latest.bizdate ? `${latest.bizdate.slice(0, 4)}-${latest.bizdate.slice(4, 6)}-${latest.bizdate.slice(6, 8)}` : null,
        foreignQuant: fq, organQuant: oq,
        foreignValue: close != null ? Math.round(fq * close) : null,
        organValue: close != null ? Math.round(oq * close) : null,
        doubleBuy: fq > 0 && oq > 0,
        doubleSell: fq < 0 && oq < 0,
      } : null,
    };
  } catch { return null; } finally { clearTimeout(t); }
}

// symbols: ['005930.KS', ...] -> { symbol: fundamental }
async function fetchKrFundamentals(symbols, { concurrency = 10, timeoutMs = 6000 } = {}) {
  const out = {};
  if (process.env.NAVER_DISABLE === '1') return out;
  const uniq = [...new Set((symbols || []).filter(Boolean))];
  for (let i = 0; i < uniq.length; i += concurrency) {
    const chunk = uniq.slice(i, i + concurrency);
    const rows = await Promise.all(chunk.map(async (s) => [s, await fetchKrFundamental(s, timeoutMs)]));
    for (const [s, v] of rows) if (v) out[s] = v;
    if (i + concurrency < uniq.length) await sleep(80);
  }
  console.log(`kr-fundamentals: ${Object.keys(out).length}/${uniq.length} symbols`);
  return out;
}

// ---- 점수 공식 (화면에 공개하는 것과 동일) ----
// 저점 관찰 100점 = 저점 근접 40 + 고점 대비 낙폭 30 + 거래량 15 + 수급 15
function dipScore({ posFromLowPct, drawdownPct, volRatio, flow, isUs }) {
  const near = clamp(40 - posFromLowPct * 0.8, 0, 40); // 최저가=40, 최저가+50%=0
  const drop = clamp(-drawdownPct * 0.5, 0, 30); // 고점 대비 -60% 이하=30
  const vol = volRatio == null ? 5 : clamp((volRatio - 0.8) * 10, 0, 15); // 평균 2.3배=15
  const flowPts = isUs || !flow ? 7 : flow.doubleBuy ? 15 : (flow.foreignQuant > 0 || flow.organQuant > 0) ? 8 : 0;
  return Math.round(near + drop + vol + flowPts);
}
// 장기 가치 100점 = PER 30 + PBR 25 + 배당 20 + 수급 15 + 시총 안정성 10
function longScore({ per, pbr, dividendYield, flow, isUs, marketCap }) {
  const perPts = clamp(25 - per, 0, 20) / 20 * 30; // PER 5 이하=30, 25 이상=0
  const pbrPts = clamp(3 - pbr, 0, 2.5) / 2.5 * 25; // PBR 0.5 이하=25, 3 이상=0
  const divPts = clamp((dividendYield ?? 0) * 6, 0, 20); // 배당 3.3% 이상=20
  const flowPts = isUs || !flow ? 7 : flow.doubleBuy ? 15 : (flow.foreignQuant > 0 || flow.organQuant > 0) ? 8 : 0;
  const capPts = marketCap == null ? 0
    : clamp((Math.log10(marketCap / (isUs ? 1e10 : 1e12))) * 5 + 5, 0, 10);
  return Math.round(perPts + pbrPts + divPts + flowPts + capPts);
}

function newsFor(name, headlines) {
  return (headlines || []).filter((h) => h.title && h.title.includes(name)).slice(0, 2)
    .map(({ title, link, pubDate }) => ({ title, link, pubDate }));
}

// candidates: [{symbol, name, price, changePct, currency, marketCap,
//   tradingValue, volume, avgVolume, fund:{high52,low52,per,pbr,
//   dividendYield,perAsOf,volRatio,flow}}]
function buildDipItems(candidates, { isUs = false, limit = 20 } = {}) {
  const rows = [];
  for (const q of candidates || []) {
    const f = q.fund || {};
    if (q.price == null || !f.low52 || !f.high52 || f.high52 <= f.low52) continue;
    const posFromLowPct = round2(((q.price - f.low52) / f.low52) * 100);
    const drawdownPct = round2(((q.price - f.high52) / f.high52) * 100);
    const volRatio = f.volRatio ?? (q.avgVolume && q.volume ? round2(q.volume / q.avgVolume) : null);
    const score = dipScore({ posFromLowPct, drawdownPct, volRatio, flow: f.flow, isUs });
    const tags = [];
    if (posFromLowPct <= 10) tags.push('52주 저점 근접');
    else if (posFromLowPct <= 25) tags.push('저점권');
    if (drawdownPct <= -40) tags.push('고점 대비 큰 낙폭');
    if (volRatio != null && volRatio >= 1.5) tags.push('거래량 증가');
    if (f.flow?.doubleBuy) tags.push('외국인·기관 쌍끌이 매수');
    if (!tags.length) tags.push('낙폭 관찰');
    rows.push({
      symbol: q.symbol, name: q.name, price: q.price, changePct: q.changePct ?? null,
      currency: q.currency || (isUs ? 'USD' : 'KRW'),
      marketCap: q.marketCap ?? null, tradingValue: q.tradingValue ?? null,
      volume: q.volume ?? null, avgVolume: q.avgVolume ?? null,
      score, tags,
      reason: `52주 최저가보다 ${posFromLowPct}% 위, 52주 최고가 대비 ${drawdownPct}% 위치예요.`
        + (volRatio != null ? ` 최근 거래량은 이전 평균의 ${volRatio}배예요.` : '')
        + (f.flow?.doubleBuy ? ' 외국인·기관이 함께 순매수했어요.' : ''),
      risk: '저점에 가깝다는 것은 그만큼 떨어졌다는 뜻이기도 해요. 실적·업황 악화가 반영된 것일 수 있어 추가 하락 가능성을 배제할 수 없습니다.',
      metrics: {
        low52: f.low52, high52: f.high52, posFromLowPct, drawdownPct, volRatio,
        per: f.per ?? null, pbr: f.pbr ?? null, dividendYield: f.dividendYield ?? null,
        flow: f.flow || null,
      },
    });
  }
  rows.sort((a, b) => b.score - a.score || a.metrics.posFromLowPct - b.metrics.posFromLowPct);
  return { items: rows.slice(0, limit), screened: rows.length };
}

function buildLongItems(candidates, { headlines = [], limit = 20 } = {}) {
  const rows = [];
  for (const q of candidates || []) {
    const f = q.fund || {};
    const isUs = q.currency === 'USD';
    // 적자(PER 음수·없음)는 저평가로 보지 않고 제외, 시총 하한으로 안정성 확보
    if (q.price == null || !(f.per > 0) || !(f.pbr > 0)) continue;
    if (q.marketCap == null || q.marketCap < (isUs ? 1e10 : 1e12)) continue;
    const score = longScore({ per: f.per, pbr: f.pbr, dividendYield: f.dividendYield, flow: f.flow, isUs, marketCap: q.marketCap });
    const tags = [];
    if (f.per <= 8) tags.push('낮은 PER');
    if (f.pbr <= 1) tags.push('PBR 1배 이하');
    if ((f.dividendYield ?? 0) >= 3) tags.push('배당수익률 3% 이상');
    if (f.flow?.doubleBuy) tags.push('외국인·기관 쌍끌이 매수');
    if (!tags.length) tags.push('가치 관찰');
    rows.push({
      symbol: q.symbol, name: q.name, price: q.price, changePct: q.changePct ?? null,
      currency: q.currency || (isUs ? 'USD' : 'KRW'),
      marketCap: q.marketCap, tradingValue: q.tradingValue ?? null,
      volume: q.volume ?? null, avgVolume: q.avgVolume ?? null,
      score, tags,
      reason: `PER ${f.per}배 · PBR ${f.pbr}배`
        + (f.dividendYield != null ? ` · 배당수익률 ${f.dividendYield}%` : '')
        + (f.flow?.doubleBuy ? ' · 외국인·기관 쌍끌이 매수' : '') + '예요.',
      risk: '저평가는 실적 악화나 업황 부진이 반영된 결과일 수 있어요. PER·PBR은 최근 실적 기준이라 앞으로의 실적을 보장하지 않습니다.',
      metrics: {
        per: f.per, pbr: f.pbr, dividendYield: f.dividendYield ?? null, perAsOf: f.perAsOf || null,
        low52: f.low52 ?? null, high52: f.high52 ?? null,
        posFromLowPct: f.low52 ? round2(((q.price - f.low52) / f.low52) * 100) : null,
        flow: f.flow || null,
      },
      relatedNews: newsFor(q.name, headlines),
    });
  }
  rows.sort((a, b) => b.score - a.score || a.metrics.per - b.metrics.per);
  return { items: rows.slice(0, limit), screened: rows.length };
}

const DIP_METHOD = '이렇게 골랐어요: 대형·주요 종목 후보에서 52주 최저가에 가깝고(40점), 고점 대비 낙폭이 크고(30점), 거래량이 늘고(15점), 수급이 돌아서는(15점, 해외는 중립 7점) 순으로 점수를 매긴 규칙 스크리닝이에요. AI 추천이 아니며, 저점 근접은 추가 하락 가능성을 배제하지 않아요.';
const LONG_METHOD = '이렇게 골랐어요: PER이 낮고(30점), PBR이 낮고(25점), 배당수익률이 높고(20점), 외국인·기관 수급이 좋고(15점, 해외는 중립 7점), 시총이 큰(10점) 순으로 점수를 매긴 규칙 스크리닝이에요. 적자 종목과 시총 하한(국내 1조원·해외 100억 달러) 미만은 제외했어요. AI 추천이 아니며, 저평가는 실적 악화의 반영일 수 있어요.';

module.exports = {
  fetchKrFundamentals, metricsFromInfos, parseNum,
  dipScore, longScore, buildDipItems, buildLongItems,
  DIP_METHOD, LONG_METHOD,
};
