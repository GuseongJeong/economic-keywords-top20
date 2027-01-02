// today-keywords.js — "오늘의 키워드" TOP 5-7 (site identity, 2026-12-13
// two-tab redesign: 오늘의 키워드 / 오늘의 종목).
// AI extraction lives in analyze-picks.js (analyzeKeywords); this module
// holds the shared validation + the rule-based fallback so the keyword
// tab is never empty when AI is unavailable/quota-blocked.
// Shape: data.todayKeywords = { source:'gemini'|'groq'|'rule', items:[
//   { keyword, why, heat, relatedStocks:[{symbol,name,price,changePct,
//     currency,why}], headlines:[{title,link}], relatedVideos:[...] } ] }
// Related stocks only ever come from related-universe.js (validated),
// quotes are filled by the caller (fetch-data / api/data) like headline
// related stocks. No recommendation/guarantee language is allowed.
const { RELATED_UNIVERSE, RELATED_BY_SYMBOL, isUsSymbol } = require('./related-universe');

const stripSuffix = (s) => String(s || '').trim().replace(/\.(KS|KQ)$/i, '');
const BY_CODE = new Map(RELATED_UNIVERSE.map((c) => [stripSuffix(c.symbol), c]));
const BY_NAME = new Map(RELATED_UNIVERSE.map((c) => [c.name, c]));
const trunc = (s, n) => (s == null ? '' : String(s).slice(0, n));

// Same spirit as validBriefing: observation language only.
const BANNED = /매수하세요|매도하세요|사세요|파세요|보장|반드시 오|확실히 오|수익률 보장|추천합니다|추천해요|사야|팔아야/;

function lookupStock(symbol, name) {
  return RELATED_BY_SYMBOL[symbol]
    || BY_CODE.get(stripSuffix(symbol))
    || (name ? BY_NAME.get(String(name).trim()) : null)
    || null;
}

function headlinesOf(data) {
  return [...(data.sections?.economy?.items || []), ...(data.sections?.world?.items || [])];
}

// Attach source headlines + videos for a keyword: AI-provided indexes
// first (1-based over economy+world), else headlines containing the
// keyword text. Videos are reused from those headlines (already fetched).
function attachSources(item, data, indexes) {
  const heads = headlinesOf(data);
  let picked = (Array.isArray(indexes) ? indexes : [])
    .map((i) => heads[Number(i) - 1]).filter(Boolean);
  if (!picked.length) {
    const core = item.keyword.replace(/\s+/g, '');
    picked = heads.filter((h) => h.title.replace(/\s+/g, '').includes(core));
  }
  item.headlines = picked.slice(0, 3).map((h) => ({ title: h.title, link: h.link }));
  const seen = new Set(); const videos = [];
  for (const h of picked) for (const v of (h.relatedVideos || [])) {
    if (v?.videoId && !seen.has(v.videoId) && videos.length < 3) { seen.add(v.videoId); videos.push(v); }
  }
  item.relatedVideos = videos;
  return item;
}

function quoteFromSections(data, symbol) {
  for (const k of ['krStocks', 'usStocks']) {
    const q = (data.sections?.[k]?.items || []).find((x) => x.symbol === symbol);
    if (q) return q;
  }
  return null;
}

function stockEntry(data, cand, why) {
  const q = quoteFromSections(data, cand.symbol);
  return {
    symbol: cand.symbol, name: cand.name,
    changePct: q ? q.changePct : null,
    ...(q && q.price != null ? { price: q.price } : {}),
    currency: q?.currency || (cand.market === 'US' ? 'USD' : 'KRW'),
    ...(why ? { why: trunc(why, 60) } : {}),
  };
}

// 키워드 중복 합치기 (2026-12-16: "원유 가격"과 "유가 추가 하락 전망"이
// 같은 연결 종목으로 따로 카드가 됐음). 동의어 핵심어(유가=원유 등)를
// 공유하거나, 연결 종목이 2개 이상 겹치면서 근거 헤드라인도 겹치면
// 같은 주제로 보고 하나로 합칩니다.
const SYNONYMS = [
  ['유가', '원유', '석유'], ['금리', '기준금리'], ['환율', '원달러', '달러'],
  ['반도체', 'HBM'], ['AI', '인공지능'], ['전기차', '배터리', '2차전지'],
  ['가상자산', '비트코인', '코인'], ['부동산', '주택', '아파트'],
];
function coreTerms(keyword) {
  const words = String(keyword || '').split(/[\s·/,-]+/).filter((w) => w.length >= 2);
  const cores = new Set(words);
  for (const group of SYNONYMS) {
    if (group.some((g) => String(keyword).includes(g))) group.forEach((g) => cores.add(g));
  }
  return cores;
}
function similarKeywords(a, b) {
  const ca = coreTerms(a.keyword); const cb = coreTerms(b.keyword);
  const sharedCore = [...ca].some((w) => cb.has(w));
  const stocksA = new Set((a.relatedStocks || []).map((s) => s.symbol));
  const sharedStocks = (b.relatedStocks || []).filter((s) => stocksA.has(s.symbol)).length;
  const headsA = new Set((a.headlines || []).map((h) => h.title));
  const sharedHeads = (b.headlines || []).filter((h) => headsA.has(h.title)).length;
  // 핵심어 공유 + 종목 겹침, 또는 종목이 거의 같고 근거 기사도 겹침
  return (sharedCore && sharedStocks >= 1) || (sharedStocks >= 2 && sharedHeads >= 1) || sharedStocks >= 3;
}
function mergeKeywordInto(target, extra) {
  target.heat = Math.max(target.heat || 0, extra.heat || 0);
  if ((extra.why || '').length > (target.why || '').length) target.why = extra.why;
  const seenS = new Set(target.relatedStocks.map((s) => s.symbol));
  for (const s of extra.relatedStocks || []) {
    if (target.relatedStocks.length >= 3) break;
    if (!seenS.has(s.symbol)) { seenS.add(s.symbol); target.relatedStocks.push(s); }
  }
  const seenH = new Set((target.headlines || []).map((h) => h.title));
  for (const h of extra.headlines || []) {
    if ((target.headlines || []).length >= 3) break;
    if (!seenH.has(h.title)) { seenH.add(h.title); target.headlines.push(h); }
  }
  const seenV = new Set((target.relatedVideos || []).map((v) => v.videoId));
  for (const v of extra.relatedVideos || []) {
    if ((target.relatedVideos || []).length >= 3) break;
    if (v?.videoId && !seenV.has(v.videoId)) { seenV.add(v.videoId); target.relatedVideos.push(v); }
  }
  return target;
}
function dedupeKeywords(items) {
  const out = [];
  for (const item of items) {
    const dup = out.find((o) => similarKeywords(o, item));
    if (dup) mergeKeywordInto(dup, item);
    else out.push(item);
  }
  return out;
}

// Validate an AI keyword answer. Returns items array or null (caller
// keeps the rule fallback). Invented symbols are dropped; a keyword
// left with no valid related stock is dropped; fewer than 5 surviving
// keywords rejects the whole answer. Pure-ish (reads data) — tested.
function validKeywords(parsed, data) {
  const raw = Array.isArray(parsed?.keywords) ? parsed.keywords : null;
  if (!raw) return null;
  const out = []; const seenKw = new Set();
  for (const k of raw) {
    const keyword = trunc(k?.keyword, 24).trim();
    const why = trunc(k?.why, 160).trim();
    if (!keyword || !why || seenKw.has(keyword)) continue;
    if (BANNED.test(keyword) || BANNED.test(why)) return null;
    const seen = new Set(); const stocks = [];
    for (const s of (Array.isArray(k.stocks) ? k.stocks : [])) {
      const cand = lookupStock(s?.symbol, s?.name);
      if (!cand || seen.has(cand.symbol)) continue;
      if (s?.reason && BANNED.test(s.reason)) return null;
      seen.add(cand.symbol);
      stocks.push(stockEntry(data, cand, s?.reason));
      if (stocks.length >= 3) break;
    }
    if (!stocks.length) continue;
    seenKw.add(keyword);
    const heat = Math.max(1, Math.min(100, Math.round(Number(k.heat) || 50)));
    out.push(attachSources({ keyword, why, heat, relatedStocks: stocks }, data, k.headlineIndexes));
    if (out.length >= 10) break; // 합친 뒤 줄어들 수 있어 후보를 넉넉히 받음
  }
  const deduped = dedupeKeywords(out);
  // 합치기로 5개 미만이 되면 규칙 키워드(호출 전 data.todayKeywords에
  // 들어 있는 예비 목록)에서 겹치지 않는 것으로 채웁니다.
  if (deduped.length < 5) {
    for (const cand of (data?.todayKeywords?.items || [])) {
      if (deduped.length >= 5) break;
      if (!cand?.keyword || !(cand.relatedStocks || []).length) continue;
      if (deduped.some((o) => similarKeywords(o, cand))) continue;
      deduped.push(cand);
    }
  }
  return deduped.length >= 5 ? deduped.slice(0, 7) : null;
}

// ---- Rule fallback -------------------------------------------------
// Theme dictionary: keyword -> match terms + plain-language why.
// Themes mirror related-universe themes so related stocks aggregate
// naturally from per-headline picks.
const THEMES = [
  ['반도체', ['반도체', 'HBM', '파운드리'], 'AI와 전자제품의 핵심 부품이라, 반도체 뉴스는 삼성전자·SK하이닉스 같은 큰 회사 주가에 바로 영향을 줘요.'],
  ['AI', ['AI', '인공지능', '챗GPT', '데이터센터'], '인공지능 투자가 늘면 반도체와 인터넷 회사가 함께 주목받아요.'],
  ['금리', ['금리', '기준금리', '연준', 'FOMC', '국고채'], '금리는 돈 빌리는 값이에요. 오르고 내리면 은행과 성장주 주가가 민감하게 움직여요.'],
  ['환율', ['환율', '원달러', '달러 강세', '달러 약세'], '환율이 오르면 수출 회사는 유리하고, 수입이 많은 회사는 부담이 커져요.'],
  ['전기차·배터리', ['전기차', '배터리', '2차전지', '양극재'], '전기차 판매와 배터리 가격이 자동차·배터리 회사 실적을 좌우해요.'],
  ['자동차', ['자동차', '현대차', '기아', '관세'], '자동차는 수출 비중이 커서 해외 정책과 환율 뉴스에 민감해요.'],
  ['방산·조선', ['방산', '조선', '무기', '수주'], '해외 수주 뉴스가 나오면 조선·방산 회사가 크게 움직이는 경우가 많아요.'],
  ['바이오', ['바이오', '신약', '임상', '제약'], '신약 임상 결과 하나에 주가가 크게 오르내리는 업종이에요.'],
  ['금융·은행', ['은행', '금융', '대출', '예금'], '금리와 대출 규제가 은행 실적에 직접 닿아요.'],
  ['에너지·유가', ['유가', '원유', '에너지', '전력', '원전'], '유가와 전기 요금은 정유·전력 회사뿐 아니라 물가 전체에 영향을 줘요.'],
  ['부동산', ['부동산', '아파트', '청약', '주택'], '집값과 대출 규제는 건설·은행·소비까지 연결돼요.'],
  ['물가·고용', ['물가', '소비자물가', '고용', '실업', '일자리'], '물가와 고용 숫자는 금리 결정의 근거라 시장 전체가 주목해요.'],
  ['중국', ['중국', '시진핑', '위안'], '중국은 한국 수출의 큰 고객이라, 중국 뉴스는 반도체·화장품·철강에 닿아요.'],
  ['미국 정책', ['트럼프', '미국', '관세', '백악관'], '미국 정책은 수출과 환율을 통해 한국 회사들에도 영향을 줘요.'],
  ['코스피·증시', ['코스피', '코스닥', '증시', '주가'], '지수 자체가 오르내린 날은 큰 회사들부터 함께 움직여요.'],
  ['엔터·콘텐츠', ['엔터', 'K팝', '드라마', '게임'], '콘텐츠 흥행 뉴스는 엔터·게임 회사 주가에 바로 반영돼요.'],
  ['식품·유통', ['식품', '유통', '편의점', '백화점', '소비'], '사람들이 지갑을 여는지가 식품·유통 회사 실적을 결정해요.'],
  ['항공·여행', ['항공', '여행', '관광', '공항'], '여행 수요와 유가가 항공·여행 회사 실적을 좌우해요.'],
  ['가상자산', ['가상자산', '비트코인', '코인', '디지털자산'], '코인 가격이 흔들리면 관련 금융·플랫폼 종목도 함께 움직여요.'],
  ['정책·예산', ['예산', '정책', '정부', '국회', '법안'], '정부 예산과 법안은 어느 업종에 돈이 가는지를 정해요.'],
];

const THEME_STOCKS = {
  '반도체': ['005930.KS','000660.KS','042700.KS'], 'AI': ['NVDA','005930.KS','035420.KS'],
  '금리': ['105560.KS','055550.KS','JPM'], '환율': ['005930.KS','005380.KS','000660.KS'],
  '전기차·배터리': ['373220.KS','005380.KS','TSLA'], '자동차': ['005380.KS','000270.KS','012330.KS'],
  '방산·조선': ['012450.KS','042660.KS','064350.KS'], '바이오': ['207940.KS','068270.KS','LLY'],
  '금융·은행': ['105560.KS','055550.KS','JPM'], '에너지·유가': ['096770.KS','015760.KS','XOM'],
  '부동산': ['000720.KS','105560.KS','006360.KS'], '물가·고용': ['105560.KS','JPM','WMT'],
  '중국': ['005930.KS','090430.KS','051900.KS'], '미국 정책': ['005930.KS','005380.KS','NVDA'],
  '코스피·증시': ['005930.KS','000660.KS','105560.KS'], '엔터·콘텐츠': ['352820.KQ','041510.KQ','253450.KQ'],
  '식품·유통': ['003230.KS','139480.KS','097950.KS'], '항공·여행': ['003490.KS','032680.KQ','089590.KQ'],
  '가상자산': ['035720.KS','039490.KS','005940.KS'], '정책·예산': ['000720.KS','034020.KS','105560.KS'],
};

function ruleKeywords(data) {
  const heads = headlinesOf(data);
  const scored = THEMES.map(([keyword, terms, why]) => {
    const matched = heads.filter((h) => terms.some((t) => h.title.includes(t)));
    return { keyword, terms, why, matched, score: matched.length };
  }).filter((t) => t.score > 0)
    .sort((a, b) => b.score - a.score);
  const picked = scored.slice(0, 7);
  // Very quiet news day: top up with the most-mentioned themes overall
  // is impossible (score 0), so fall back to fixed market basics.
  const basics = ['코스피·증시', '금리', '환율', '반도체', 'AI'];
  for (const b of basics) {
    if (picked.length >= 5) break;
    if (!picked.some((p) => p.keyword === b)) {
      const t = THEMES.find(([k]) => k === b);
      picked.push({ keyword: t[0], terms: t[1], why: t[2], matched: [], score: 0 });
    }
  }
  const maxScore = Math.max(1, ...picked.map((p) => p.score));
  const items = picked.slice(0, 7).map((t) => {
    // Aggregate related stocks from matching headlines (frequency first),
    // then theme stocks from the universe as filler.
    const freq = new Map();
    const themeWords0 = t.keyword.split(/[·\s]/).filter(Boolean);
    for (const h of t.matched) for (const s of (h.relatedStocks || [])) {
      const cand = lookupStock(s.symbol, s.name);
      if (!cand) continue;
      // 근거 문장 없이 기사에서 집계된 종목은 키워드 테마와 맞을 때만:
      // NAVER처럼 여러 기사에 반복되는 기본 관련주가 미국 정책·금융·
      // 에너지 카드 맨 앞까지 끌려오는 걸 막아요. AI처럼 테마가 맞는
      // 카드에서는 그대로 남고, 빈자리는 아래 테마 종목으로 채웁니다.
      const themeHit = cand.themes.some((th) => themeWords0.includes(th) || t.terms.includes(th));
      const isThemeStock = (THEME_STOCKS[t.keyword] || []).includes(cand.symbol);
      if (!themeHit && !isThemeStock && !s.why) continue;
      const cur = freq.get(cand.symbol) || { cand, n: 0, why: s.why };
      cur.n++; if (!cur.why && s.why) cur.why = s.why;
      freq.set(cand.symbol, cur);
    }
    const stocks = [...freq.values()].sort((a, b) => b.n - a.n).slice(0, 3)
      .map(({ cand, why }) => stockEntry(data, cand, why));
    if (stocks.length < 3) {
      for (const sym of (THEME_STOCKS[t.keyword] || [])) {
        if (stocks.length >= 3) break;
        const cand = RELATED_BY_SYMBOL[sym];
        if (cand && !stocks.some((s) => s.symbol === cand.symbol)) {
          stocks.push(stockEntry(data, cand, `${t.keyword}와 연결되는 종목이에요`));
        }
      }
      const themeWords = t.keyword.split(/[·\s]/).filter(Boolean);
      for (const cand of RELATED_UNIVERSE) {
        if (stocks.length >= 3) break;
        if (stocks.some((s) => s.symbol === cand.symbol)) continue;
        if (cand.themes.some((th) => themeWords.includes(th) || t.terms.includes(th))) {
          stocks.push(stockEntry(data, cand, `${t.keyword}와 연결되는 종목이에요`));
        }
      }
    }
    const item = {
      keyword: t.keyword, why: t.why,
      heat: Math.round(40 + (t.score / maxScore) * 60),
      relatedStocks: stocks,
    };
    return attachSources(item, data, t.matched.map((h) => heads.indexOf(h) + 1));
  }).filter((i) => i.relatedStocks.length);
  return { source: 'rule', items };
}

module.exports = { validKeywords, ruleKeywords, dedupeKeywords, similarKeywords, BANNED };
