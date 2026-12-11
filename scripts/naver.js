// naver.js — Korean quotes from Naver Finance (unofficial internal endpoints).
// Naver has NO official public finance API. These are the same endpoints the
// Naver Finance website itself uses, called server-side from Node:
//   - Realtime quotes:  polling.finance.naver.com/api/realtime
//     ?query=SERVICE_ITEM:005930,000660,... (batch, JSON)
//     Fields per item: nv (current price), pcv (prev close), aq (volume),
//     aa (trading value, KRW), countOfListedStock (listed shares).
//     Market cap is computed: nv * countOfListedStock — Yahoo's chart API
//     has no market-cap field, which is why the page used to show
//     '시총 확인 불가'. No official ranking API was found (the old
//     sise_market_sum.naver page 302-redirects to stock.naver.com, a
//     Next.js shell, and api.stock.naver.com/stock/kr/.../capitalization
//     returns 404), so ranking is computed from the curated universe in
//     fetch-data.js, exactly as the Yahoo path does.
//   - Average volume: fchart.stock.naver.com/sise.nhn (legacy chart XML,
//     25 daily candles) — mean volume of the days before today.
// On ANY failure this module throws / returns empty, and fetch-data.js
// falls back to the Yahoo fetch for that section, so the page never
// ends up empty. If Naver changes or blocks these endpoints, the Yahoo
// fallback keeps the daily refresh working.
// Env: NAVER_DISABLE=1 skips Naver entirely (used to test the fallback).
const NAVER_UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  'Referer': 'https://finance.naver.com/',
  'Accept': 'application/json, text/xml, */*',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (v, d = 0) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

async function fetchText(url, timeoutMs = 9000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: NAVER_UA, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

// Batch realtime quotes for 6-digit codes (stocks, KOSDAQ, ETFs alike).
async function naverRealtime(codes) {
  const byCode = {};
  for (let i = 0; i < codes.length; i += 10) {
    const chunk = codes.slice(i, i + 10);
    const txt = await fetchText(`https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:${chunk.join(',')}`);
    const j = JSON.parse(txt);
    const datas = j?.result?.areas?.[0]?.datas || [];
    if (!datas.length) throw new Error('naver realtime: no datas');
    for (const d of datas) byCode[d.cd] = d;
    await sleep(120);
  }
  return byCode;
}

// Mean daily volume of the ~24 trading days before today (for volume-ratio scoring).
async function naverAvgVolume(code6) {
  try {
    const xml = await fetchText(`https://fchart.stock.naver.com/sise.nhn?symbol=${code6}&timeframe=day&count=25&requestType=0`);
    const vols = [...xml.matchAll(/<item data="[^"]*\|(\d+)" \/>/g)].map((m) => Number(m[1])).filter((v) => v > 0);
    if (vols.length < 2) return null;
    const prev = vols.slice(0, -1); // exclude today
    return Math.round(prev.reduce((a, b) => a + b, 0) / prev.length);
  } catch { return null; }
}

// Fetch one Korean section from Naver. universeList is [[yahooSymbol, koName], ...]
// (symbols like '005930.KS'). Returns { items, fetched, universe } in the
// same shape as fetchSection() in fetch-data.js, or throws on failure.
async function naverSection(universeList, sortBy) {
  if (process.env.NAVER_DISABLE === '1') throw new Error('naver disabled by NAVER_DISABLE=1');
  const codes = universeList.map(([s]) => s.replace(/\.(KS|KQ)$/, ''));
  const quotes = await naverRealtime(codes);
  const out = [];
  for (let i = 0; i < universeList.length; i += 6) {
    const chunk = universeList.slice(i, i + 6);
    const rows = await Promise.all(chunk.map(async ([sym, ko]) => {
      const code6 = sym.replace(/\.(KS|KQ)$/, '');
      const d = quotes[code6];
      if (!d || d.nv == null || d.pcv == null) return null;
      const price = Number(d.nv);
      const prev = Number(d.pcv);
      const changePct = prev ? round(((price - prev) / prev) * 100, 2) : null;
      const volume = d.aq != null ? Number(d.aq) : null;
      const tradingValue = d.aa != null ? Math.round(Number(d.aa)) : null;
      const listed = d.countOfListedStock != null ? Number(d.countOfListedStock) : null;
      const marketCap = listed ? Math.round(price * listed) : null;
      const avgVolume = await naverAvgVolume(code6);
      return {
        symbol: sym, name: ko, englishName: ko,
        price: round(price), changePct, volume,
        avgVolume: avgVolume ?? null,
        marketCap, tradingValue, currency: 'KRW',
      };
    }));
    out.push(...rows.filter(Boolean));
    await sleep(150);
  }
  if (sortBy === 'marketCap') out.sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0));
  else if (sortBy === 'tradingValue') out.sort((a, b) => (b.tradingValue ?? 0) - (a.tradingValue ?? 0));
  else if (sortBy === 'volume') out.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  return { items: out.slice(0, 20), fetched: out.length, universe: universeList.length };
}

// Lightweight realtime quotes for arbitrary symbols (Gemini-picked related
// stocks). No per-symbol avgVolume fetch — only price/changePct are needed.
// Returns { symbol: {symbol, price, changePct, volume, marketCap, tradingValue} }.
// A chunk with no valid codes is skipped, never throws the whole call.
async function naverQuotes(symbols) {
  if (process.env.NAVER_DISABLE === '1') throw new Error('naver disabled by NAVER_DISABLE=1');
  const out = {};
  const codes = [...new Set(symbols)];
  for (let i = 0; i < codes.length; i += 10) {
    const chunk = codes.slice(i, i + 10);
    try {
      const txt = await fetchText(`https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:${chunk.map((s) => s.replace(/\.(KS|KQ)$/, '')).join(',')}`);
      const datas = JSON.parse(txt)?.result?.areas?.[0]?.datas || [];
      for (const d of datas) {
        if (d.nv == null || d.pcv == null) continue;
        const sym = chunk.find((s) => s.replace(/\.(KS|KQ)$/, '') === d.cd);
        if (!sym) continue;
        const price = Number(d.nv), prev = Number(d.pcv);
        out[sym] = {
          symbol: sym, price: round(price),
          changePct: prev ? round(((price - prev) / prev) * 100, 2) : null,
          volume: d.aq != null ? Number(d.aq) : null,
          marketCap: d.countOfListedStock != null ? Math.round(price * Number(d.countOfListedStock)) : null,
          tradingValue: d.aa != null ? Math.round(Number(d.aa)) : null,
        };
      }
    } catch (e) { console.log('naverQuotes chunk skipped:', String(e).slice(0, 120)); }
    await sleep(120);
  }
  return out;
}

module.exports = { naverSection, naverRealtime, naverAvgVolume, naverQuotes };
