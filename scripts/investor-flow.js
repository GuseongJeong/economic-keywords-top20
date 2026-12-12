// investor-flow.js — 국내 종목별 외국인·기관 순매수 (수급).
// 소스: m.stock.naver.com/api/stock/{code}/trend (2026-12-12 실측:
// bizdate, foreignerPureBuyQuant, organPureBuyQuant, closePrice).
// 수량은 주식 수이며, 금액은 종가×수량으로 계산한 근사치입니다.
// 시장 전체(코스피) 투자자별 순매수는 키 없는 소스를 찾지 못해
// (구 finance.naver.com 페이지는 종료, 집계 API는 응답 없음)
// 국내 TOP 20 합산과 쌍끌이 종목 수로 대신 표시하고, 그 사실을
// 화면에 그대로 적습니다. 수급은 전일 확정치가 최신입니다.
// 실패 종목은 빠지고, 전부 실패하면 null을 반환합니다.
const NAVER_UA = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
  Referer: 'https://m.stock.naver.com/',
  Accept: 'application/json',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => { const n = Number(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : null; };

async function trendFor(code6, timeoutMs) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(`https://m.stock.naver.com/api/stock/${code6}/trend`, { headers: NAVER_UA, signal: c.signal });
    if (!r.ok) return null;
    const rows = await r.json().catch(() => null);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row?.bizdate) return null;
    const foreignQuant = num(row.foreignerPureBuyQuant);
    const organQuant = num(row.organPureBuyQuant);
    const close = num(row.closePrice);
    if (foreignQuant == null || organQuant == null) return null;
    return {
      date: `${row.bizdate.slice(0, 4)}-${row.bizdate.slice(4, 6)}-${row.bizdate.slice(6, 8)}`,
      foreignQuant, organQuant,
      foreignValue: close != null ? Math.round(foreignQuant * close) : null,
      organValue: close != null ? Math.round(organQuant * close) : null,
      doubleBuy: foreignQuant > 0 && organQuant > 0,
      doubleSell: foreignQuant < 0 && organQuant < 0,
    };
  } catch { return null; } finally { clearTimeout(t); }
}

// items: krStocks items (symbol '005930.KS'). 각 item에 investorFlow를
// 붙이고 요약 객체를 반환합니다. 전부 실패하면 null.
async function attachInvestorFlow(items, { concurrency = 8, timeoutMs = 6000 } = {}) {
  if (process.env.NAVER_DISABLE === '1' || !items?.length) return null;
  const flows = {};
  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency);
    const rows = await Promise.all(chunk.map(async (it) => [it.symbol, await trendFor(String(it.symbol).replace(/\.(KS|KQ)$/, ''), timeoutMs)]));
    for (const [s, v] of rows) if (v) flows[s] = v;
    if (i + concurrency < items.length) await sleep(80);
  }
  const got = items.filter((it) => flows[it.symbol]);
  if (!got.length) { console.log('investor-flow: 0 items'); return null; }
  for (const it of got) it.investorFlow = flows[it.symbol];
  const date = got.map((it) => flows[it.symbol].date).sort().pop();
  const sum = (k) => got.reduce((a, it) => a + (flows[it.symbol][k] || 0), 0);
  const summary = {
    date,
    count: got.length,
    total: items.length,
    foreignValue: sum('foreignValue'),
    organValue: sum('organValue'),
    doubleBuy: got.filter((it) => flows[it.symbol].doubleBuy).map((it) => it.name),
    doubleSellCount: got.filter((it) => flows[it.symbol].doubleSell).length,
    note: `국내 시총 TOP ${items.length} 합산 (종가×순매수 수량 근사) · 네이버 증권`,
  };
  console.log(`investor-flow: ${got.length}/${items.length} items, date ${date}, doubleBuy ${summary.doubleBuy.length}`);
  return summary;
}

module.exports = { attachInvestorFlow };
