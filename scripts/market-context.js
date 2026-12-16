// market-context.js — 시장 맥락 스트립 데이터 (지수·환율·금리·원자재).
// 코스피/코스닥은 네이버 증권 실시간 폴링(SERVICE_INDEX, 2026-12-12 실측:
// nv는 지수×100, cr은 전일대비 등락률%), 실패하면 Yahoo(^KS11/^KQ11)로
// 대체합니다. S&P 500·나스닥·원/달러·VIX·미국 10년물·WTI·금은 Yahoo
// 차트 API를 씁니다. 가져오지 못한 항목은 빼고 표시합니다 — 없는 숫자는
// 만들지 않습니다. 네이버는 공식 금융 API가 없어 내부 주소를 쓰며,
// 막히면 해당 항목만 사라지고 나머지는 그대로 동작합니다.
const NAVER_UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Referer: 'https://finance.naver.com/',
  Accept: 'application/json, */*',
};
const YAHOO_UA = { 'User-Agent': 'Mozilla/5.0 (compatible; EconomicKeywordsBot/1.0)', Accept: 'application/json, */*' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (v, d = 2) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

async function fetchJson(url, headers, timeoutMs = 8000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers, signal: c.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

// 표시 순서와 서식. decimals/prefix/suffix는 프론트엔드가 그대로 씁니다.
const CONTEXT_DEFS = [
  { key: 'kospi', label: '코스피', naverIndex: 'KOSPI', yahoo: '^KS11', decimals: 2 },
  { key: 'kosdaq', label: '코스닥', naverIndex: 'KOSDAQ', yahoo: '^KQ11', decimals: 2 },
  { key: 'sp500', label: 'S&P 500', yahoo: '^GSPC', decimals: 2 },
  { key: 'nasdaq', label: '나스닥', yahoo: '^IXIC', decimals: 2 },
  { key: 'usdkrw', label: '원/달러', yahoo: 'KRW=X', decimals: 2, suffix: '원' },
  { key: 'vix', label: 'VIX', yahoo: '^VIX', decimals: 2 },
  { key: 'us10y', label: '미국 10년물', yahoo: '^TNX', decimals: 2, suffix: '%' },
  { key: 'wti', label: 'WTI 유가', yahoo: 'CL=F', decimals: 2, prefix: '$' },
  { key: 'gold', label: '금', yahoo: 'GC=F', decimals: 1, prefix: '$' },
];

async function naverIndices() {
  if (process.env.NAVER_DISABLE === '1') throw new Error('naver disabled by NAVER_DISABLE=1');
  const j = await fetchJson('https://polling.finance.naver.com/api/realtime?query=SERVICE_INDEX:KOSPI,KOSDAQ', NAVER_UA);
  const datas = j?.result?.areas?.[0]?.datas || [];
  const out = {};
  for (const d of datas) {
    if (d.nv == null) continue;
    out[d.cd] = { value: round(Number(d.nv) / 100, 2), changePct: d.cr != null ? round(Number(d.cr), 2) : null };
  }
  if (!Object.keys(out).length) throw new Error('naver index: no datas');
  return out;
}

async function yahooContextQuote(symbol) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const j = await fetchJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10d&interval=1d`, YAHOO_UA);
      const meta = j?.chart?.result?.[0]?.meta;
      const closes = (j?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter((v) => v != null);
      if (!meta || meta.regularMarketPrice == null) throw new Error('no price');
      const price = meta.regularMarketPrice;
      const prev = closes.length >= 2 ? closes[closes.length - 2] : null;
      const changePct = prev ? round(((price - prev) / prev) * 100, 2)
        : (meta.regularMarketChangePercent != null ? round(meta.regularMarketChangePercent, 2) : null);
      return { value: price, changePct };
    } catch (e) { if (attempt === 1) return null; await sleep(500); }
  }
  return null;
}

// [{key,label,value,changePct,decimals,prefix?,suffix?}] — 실패 항목 제외.
async function fetchMarketContext() {
  const naver = await naverIndices().catch((e) => {
    console.log('market-context: naver index failed, Yahoo fallback:', String(e).slice(0, 120));
    return {};
  });
  const rows = await Promise.all(CONTEXT_DEFS.map(async (def) => {
    let q = def.naverIndex ? naver[def.naverIndex] : null;
    if (!q && def.yahoo) q = await yahooContextQuote(def.yahoo);
    if (!q || q.value == null) return null;
    return {
      key: def.key, label: def.label,
      value: round(q.value, Math.max(def.decimals, 2)),
      changePct: q.changePct ?? null,
      decimals: def.decimals,
      ...(def.prefix ? { prefix: def.prefix } : {}),
      ...(def.suffix ? { suffix: def.suffix } : {}),
    };
  }));
  const out = rows.filter(Boolean);
  console.log(`market-context: ${out.length}/${CONTEXT_DEFS.length} items (${out.map((r) => r.key).join(',')})`);
  return out;
}

const fmtVal = (it) => it == null ? null
  : `${it.prefix || ''}${Number(it.value).toLocaleString('ko-KR', { minimumFractionDigits: it.decimals ?? 2, maximumFractionDigits: it.decimals ?? 2 })}${it.suffix || ''}`;
const fmtChg = (it) => it?.changePct == null ? '' : `${it.changePct > 0 ? '▲' : it.changePct < 0 ? '▼' : ''}${Math.abs(it.changePct).toFixed(2)}%`;

// "[연합뉴스 이 시각 헤드라인] - 10:30" 같은 메타 제목 판정.
// 대표 뉴스·브리핑 근거·관련 영상 검색어로 쓰면 안 되는 제목입니다.
function isMetaHeadline(t) {
  return /이 시각 헤드라인|^\[연합뉴스\]|^\[.*헤드라인\]/.test(String(t || '').trim());
}

// AI가 없을 때의 규칙 브리핑: 시장 맥락 숫자와 헤드라인을 기계적으로
// 조합합니다. 없는 숫자는 쓰지 않고, 항목이 없으면 그 문장을 빼거나
// 확인 불가로 솔직하게 적습니다.
function ruleBriefing(data) {
  const ctx = Object.fromEntries((data.marketContext || []).map((i) => [i.key, i]));
  const eco = data.sections?.economy?.items || [];
  const world = data.sections?.world?.items || [];
  const krPick = data.sections?.krStocks?.picks?.[0];
  const dir = (it) => it?.changePct == null ? '방향 확인 불가' : it.changePct > 0 ? '상승' : it.changePct < 0 ? '하락' : '보합';
  const lines = [];
  // 1줄: 간밤 미국장
  const us = [ctx.sp500, ctx.nasdaq].filter(Boolean);
  if (us.length) lines.push(`간밤 미국장은 ${us.map((i) => `${i.label} ${fmtVal(i)}(${fmtChg(i)})`).join(', ')}로 마감했어요.${ctx.vix ? ` 변동성 지표 VIX는 ${fmtVal(ctx.vix)}(${fmtChg(ctx.vix)})예요.` : ''}`);
  // 2줄: 국내 지수 + 환율·금리·유가
  const kr = [ctx.kospi, ctx.kosdaq].filter(Boolean);
  const macro = [ctx.usdkrw, ctx.us10y, ctx.wti, ctx.gold].filter(Boolean);
  if (kr.length || macro.length) {
    const parts = [];
    if (kr.length) parts.push(`국내 지수는 ${kr.map((i) => `${i.label} ${fmtVal(i)}(${fmtChg(i)})`).join(', ')}예요`);
    if (macro.length) parts.push(macro.map((i) => `${i.label} ${fmtVal(i)}(${fmtChg(i)})`).join(', '));
    lines.push(parts.join('. ') + '.');
  }
  // 3줄: 오늘 볼 것 — 경제 헤드라인 + 주목 1위
  // "[연합뉴스 이 시각 헤드라인]" 같은 메타 제목은 대표 뉴스로 쓰지 않음
  const ecoTop = eco.find((i) => i?.title && !isMetaHeadline(i.title));
  const watch = [];
  if (ecoTop?.title) watch.push(`오늘 경제 뉴스는 “${ecoTop.title}” 등이 중심이에요`);
  // 주목 1위 이름은 실제 픽 데이터에서만 가져옵니다. analyze-picks가
  // AI 픽으로 교체한 뒤에는 규칙 브리핑을 다시 만들어 이름이 어긋나지
  // 않게 합니다 (2026-12-16: 브리핑 KB금융 vs 실제 1위 삼성전자).
  if (krPick?.name && krPick.score != null) watch.push(`국내 주목 1위는 ${krPick.name}(주목 점수 ${krPick.score})이에요. 가능성은 신호일 뿐 상승을 보장하지 않아요`);
  if (watch.length) lines.push(watch.join('. ') + '.');
  const worldTop = world.filter((i) => i?.title && !isMetaHeadline(i.title));
  while (lines.length < 3) {
    const w = worldTop[lines.length];
    lines.push(w?.title ? `세계 뉴스: “${w.title}”` : '오늘의 순위를 아래에서 확인하세요. 투자 판단은 본인 책임이에요.');
  }
  const headlineBase = ctx.kospi ? `코스피 ${fmtVal(ctx.kospi)} ${dir(ctx.kospi)}` : ctx.sp500 ? `S&P 500 ${fmtVal(ctx.sp500)} ${dir(ctx.sp500)}` : '오늘의 시장 한눈에';
  return { headline: `${headlineBase} — 오늘 볼 것 3가지`, lines: lines.slice(0, 3), source: 'rule' };
}

module.exports = { fetchMarketContext, ruleBriefing, isMetaHeadline, CONTEXT_DEFS };
