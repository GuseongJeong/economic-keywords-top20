// us-marketcap.js — 미국 주식·ETF 시가총액 (네이버 해외주식 내부 API).
// Yahoo 차트 API에는 시총 필드가 없어 해외 섹션이 '시총 확인 불가'로
// 나왔고, Yahoo quote/quoteSummary는 크럼 없이는 401, Nasdaq API
// info에는 시총이 없습니다(2026-12-12 실측). 네이버 해외주식 basic
// 응답의 marketValueFullRaw가 USD 시총(ETF는 상장좌수 기준 순자산
// 규모)이며 countOfListedStock도 함께 옵니다. 네이버는 공식 금융
// API가 없어 내부 주소를 쓰므로, 실패한 종목은 null로 남기고
// '확인 불가'로 표시합니다 — 없는 숫자는 만들지 않습니다.
// 종목 코드는 로이터 코드 기준입니다(나스닥 .O, NYSE 일부는 접미사
// 없음, 아멕스 등은 .K). 아래 표에 없는 종목은 변형을 순서대로
// 시도합니다.
const NAVER_UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Referer: 'https://stock.naver.com/',
  Accept: 'application/json, */*',
};
const { metricsFromInfos } = require('./screen-sections');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 2026-12-12 실측으로 확인한 로이터 코드 (유니버스 47종목 전부).
const REUTERS_CODE = {
  AAPL: 'AAPL.O', MSFT: 'MSFT.O', NVDA: 'NVDA.O', AMZN: 'AMZN.O', GOOGL: 'GOOGL.O',
  META: 'META.O', TSLA: 'TSLA.O', AVGO: 'AVGO.O', AMD: 'AMD.O', NFLX: 'NFLX.O',
  JPM: 'JPM', V: 'V', MA: 'MA', LLY: 'LLY', COST: 'COST.O', WMT: 'WMT.O',
  ORCL: 'ORCL.K', PLTR: 'PLTR.O', MU: 'MU.O', AMAT: 'AMAT.O', QCOM: 'QCOM.O',
  CRM: 'CRM', ADBE: 'ADBE.O',
  SPY: 'SPY', QQQ: 'QQQ.O', VOO: 'VOO', IWM: 'IWM', DIA: 'DIA', VTI: 'VTI',
  ARKK: 'ARKK.K', XLK: 'XLK', XLF: 'XLF', XLE: 'XLE', SMH: 'SMH.O', SOXX: 'SOXX.O',
  XLV: 'XLV', XLU: 'XLU', GLD: 'GLD', TLT: 'TLT.O', EEM: 'EEM', VEA: 'VEA',
  SCHD: 'SCHD.K', VGT: 'VGT', IBIT: 'IBIT.O', BND: 'BND.O', XBI: 'XBI', KWEB: 'KWEB.K',
};

async function fetchBasic(code, timeoutMs) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(`https://api.stock.naver.com/stock/${encodeURIComponent(code)}/basic`, { headers: NAVER_UA, signal: c.signal });
    if (!r.ok) return null;
    const d = await r.json().catch(() => null);
    if (!d || d.marketValueFullRaw == null) return null;
    const marketCap = Number(d.marketValueFullRaw);
    if (!isFinite(marketCap) || marketCap <= 0) return null;
    return {
      marketCap: Math.round(marketCap),
      listedShares: d.countOfListedStock != null ? Number(d.countOfListedStock) : null,
      currency: d.currencyType?.code || 'USD',
      // 저점/장기 스크리닝용 지표 (같은 응답의 stockItemTotalInfos)
      fund: metricsFromInfos(d.stockItemTotalInfos),
    };
  } catch { return null; } finally { clearTimeout(t); }
}

async function marketCapFor(symbol, timeoutMs) {
  const known = REUTERS_CODE[symbol];
  const candidates = known ? [known] : [`${symbol}.O`, symbol, `${symbol}.K`];
  for (const code of candidates) {
    const v = await fetchBasic(code, timeoutMs);
    if (v) return v;
  }
  return null;
}

// symbols: ['NVDA', ...] -> { NVDA: {marketCap, listedShares, currency} }
// 실패 종목은 결과에서 빠집니다. 전체 실패해도 예외를 던지지 않습니다.
async function fetchUsMarketCaps(symbols, { concurrency = 6, timeoutMs = 6000 } = {}) {
  const out = {};
  if (process.env.NAVER_DISABLE === '1') return out;
  const uniq = [...new Set((symbols || []).filter(Boolean))];
  for (let i = 0; i < uniq.length; i += concurrency) {
    const chunk = uniq.slice(i, i + concurrency);
    const rows = await Promise.all(chunk.map(async (s) => [s, await marketCapFor(s, timeoutMs)]));
    for (const [s, v] of rows) if (v) out[s] = v;
    if (i + concurrency < uniq.length) await sleep(100);
  }
  console.log(`us-marketcap: ${Object.keys(out).length}/${uniq.length} symbols`);
  return out;
}

// items 배열에 marketCap을 채웁니다(기존 값이 있으면 유지). 채운 개수 반환.
function applyUsMarketCaps(items, caps) {
  let filled = 0;
  for (const it of items || []) {
    if (it.marketCap == null && caps?.[it.symbol]?.marketCap != null) {
      it.marketCap = caps[it.symbol].marketCap;
      filled++;
    }
  }
  return filled;
}

module.exports = { fetchUsMarketCaps, applyUsMarketCaps, REUTERS_CODE };
