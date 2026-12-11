// analyze-picks.js — Gemini AI analysis for '내일 주목' picks (public version).
// Usage: node scripts/analyze-picks.js [public/data.json]
//   Reads data.json, calls the Gemini API (free tier) and replaces each
//   section's rule-based picks with AI-written picks in the SAME shape the
//   frontend already uses: {symbol, name, price, changePct, volume,
//   score 50-99, tags[], reason (<=40 chars), risk, relatedNews[] }.
//   Also adds a one-sentence summary to economy/world news items.
//   On ANY failure — no GEMINI_API_KEY, 429 / quota, 404 model, timeout,
//   bad JSON — it exits 0 and leaves the file untouched, so the workflow
//   falls back to the rule-based picks already in data.json. It never
//   invents prices: prices/changes come only from data.json, the model
//   only writes score/tags/reason/risk and picks related news from the
//   headlines already in data.json (links are taken from data, never
//   invented by the model).
//   Also adds a one-sentence summary to economy/world news items, and
//   picks related stocks per headline from the combined Korean+US candidate
//   universe in related-universe.js (validated: only listed symbols are
//   ever used). US stocks are expected for world news where no Korean
//   stock is really related; prices for US picks come from Yahoo Finance.
// Env: GEMINI_API_KEY (required), GEMINI_MODEL (optional override).
// No dependencies, Node 18+ (global fetch).
const fs = require('fs');
const { RELATED_UNIVERSE, RELATED_BY_SYMBOL } = require('./related-universe');

const DEFAULT_MODELS = [
  // 2026-12-11 verified: 2.5 models 404 for newly created keys — Google keeps
  // them free only for projects that already used them. Use the rolling
  // alias first so a future model rotation does not break the daily run.
  'gemini-flash-latest', // alias: always the current Flash model
  'gemini-3.8-flash',    // current Flash, free tier
  'gemini-3.5-flash-lite', // current Flash-Lite, free tier
  'gemini-3-flash-preview', // preview Flash, free tier
  'gemini-2.5-flash',    // kept last: free only for older projects
  'gemini-2.5-flash-lite',
];
const MODELS = (process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL, ...DEFAULT_MODELS] : DEFAULT_MODELS)
  .filter((m, i, a) => m && a.indexOf(m) === i);
const ENDPOINT = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callGemini(prompt, apiKey, timeoutMs = 15000) {
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 8192, responseMimeType: 'application/json' },
  };
  let lastErr = null;
  for (const model of MODELS) {
    try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), timeoutMs);
      let r;
      try {
        r = await fetch(`${ENDPOINT(model)}?key=${encodeURIComponent(apiKey)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body), signal: c.signal,
        });
      } finally { clearTimeout(t); }
      // 400/401/403 = bad key or bad request: another model will not fix it.
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        const e = new Error(`Gemini auth/request error HTTP ${r.status} on ${model}`);
        e.fatal = true; throw e;
      }
      if (r.status === 404) { lastErr = new Error(`model ${model} not found (HTTP 404)`); continue; } // try next model
      if (r.status === 429) { lastErr = new Error(`rate limited on ${model}`); await sleep(4000); continue; }
      if (!r.ok) { lastErr = new Error(`Gemini HTTP ${r.status}`); continue; }
      const j = await r.json();
      const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
      if (!text) throw new Error('empty Gemini response');
      return { text, model };
    } catch (e) {
      if (e.fatal) throw e;
      lastErr = e; // timeout / network: try next model once, no long retries
    }
  }
  throw lastErr || new Error('Gemini call failed');
}

function extractJson(text) {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in Gemini response');
  return JSON.parse(cleaned.slice(start, end + 1));
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(n) || 50)));
const trunc = (s, n) => (s == null ? '' : String(s).slice(0, n));

async function analyzePicks(data, apiKey, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const batchAll = !!opts.batchAll; // api/data.js: one call for all sections (serverless time limit)
  const sections = ['krStocks', 'usStocks', 'krEtfs', 'usEtfs'];
  const headlines = [...(data.sections?.economy?.items || []), ...(data.sections?.world?.items || [])]
    .map((h) => ({ title: h.title, link: h.link }));
  const headText = headlines.slice(0, 40).map((h, i) => `${i + 1}. ${h.title}`).join('\n');

  const buildPrompt = (key, items) => `당신은 한국 주식 투자 정보를 요약하는 분석가입니다. 아래 종목 목록과 오늘의 뉴스 헤드라인을 보고, 내일 오를 '가능성'이 상대적으로 높은 종목을 골라주세요. 이것은 투자 권유가 아니며, 상승을 보장하지 않습니다. 가능성에 초점을 맞추고, 근거가 없는 내용은 지어내지 마세요.
섹션: ${key}
종목 (이름, 가격, 전일대비 등락률%, 거래량, 평균거래량):
${items.map((q) => `- ${q.name} (${q.symbol}): ${q.price ?? '확인 불가'}, ${q.changePct ?? '확인 불가'}%, 거래량 ${q.volume ?? '확인 불가'}, 평균 ${q.avgVolume ?? '확인 불가'}`).join('\n')}
오늘의 뉴스 헤드라인:
${headText}
JSON만 출력하세요. 다른 문장은 쓰지 마세요. 형식: {"picks":[{"symbol":"종목코드","score":50~99 사이의 정수,"tags":["태그1","태그2"],"reason":"이유를 40자 이내 한국어 한 문장으로","risk":"리스크를 60자 이내 한국어 한 문장으로","newsIndexes":[관련 뉴스 헤드라인 번호(1부터), 최대 2개]}]}
점수는 종목끼리 비교한 상대 점수입니다. tags는 '정책','반등 기대','실적','테마주','뉴스 재료','거래량 급증','상승 모멘텀','세계 동향' 중에서 고르세요. reason과 risk에는 없는 실적·뉴스를 지어내지 말고, 주어진 등락률·거래량·헤드라인에 근거해서 쓰세요.`;

  const applyPicks = (key, aiPicks) => {
    const sec = data.sections[key];
    if (!sec || !Array.isArray(aiPicks)) return 0;
    const bySymbol = new Map(sec.items.map((q) => [q.symbol, q]));
    const out = [];
    for (const p of aiPicks) {
      const q = bySymbol.get(p.symbol);
      if (!q) continue; // model must not invent tickers
      const relatedNews = (Array.isArray(p.newsIndexes) ? p.newsIndexes : [])
        .map((i) => headlines[i - 1]).filter(Boolean).slice(0, 2);
      out.push({
        ...q, score: clamp(p.score, 50, 99),
        tags: (Array.isArray(p.tags) ? p.tags : []).slice(0, 3).map((t) => trunc(t, 12)).filter(Boolean),
        reason: trunc(p.reason, 40), risk: trunc(p.risk, 60),
        relatedNews, ai: true,
      });
    }
    if (!out.length) return 0;
    // Keep rule-based picks for any item the model skipped, so the list stays 20.
    const seen = new Set(out.map((p) => p.symbol));
    for (const old of (sec.picks || [])) if (!seen.has(old.symbol) && out.length < 20) out.push(old);
    sec.picks = out.slice(0, 20);
    return out.length;
  };

  let aiCount = 0;
  if (batchAll) {
    const allItems = sections.flatMap((k) => (data.sections[k]?.items || []).map((q) => ({ ...q, _section: k })));
    const prompt = `당신은 한국 주식 투자 정보를 요약하는 분석가입니다. 아래 4개 섹션의 종목 목록과 오늘의 뉴스 헤드라인을 보고, 섹션마다 내일 오를 '가능성'이 상대적으로 높은 종목을 골라주세요. 투자 권유가 아니며 상승을 보장하지 않습니다. 근거 없는 내용은 지어내지 마세요.
${sections.map((k) => `섹션 ${k}:\n${(data.sections[k]?.items || []).map((q) => `- ${q.name} (${q.symbol}): ${q.price ?? '확인 불가'}, ${q.changePct ?? '확인 불가'}%, 거래량 ${q.volume ?? '확인 불가'}`).join('\n')}`).join('\n')}
오늘의 뉴스 헤드라인:\n${headText}
JSON만 출력하세요. 형식: {"krStocks":{"picks":[...]},"usStocks":{"picks":[...]},"krEtfs":{"picks":[...]},"usEtfs":{"picks":[...]}} 각 picks 항목 형식: {"symbol":"종목코드","score":50~99,"tags":["태그"],"reason":"40자 이내 한 문장","risk":"60자 이내 한 문장","newsIndexes":[번호, 최대 2개]} tags는 '정책','반등 기대','실적','테마주','뉴스 재료','거래량 급증','상승 모멘텀','세계 동향' 중에서 고르세요.`;
    const { text, model } = await callGemini(prompt, apiKey, timeoutMs);
    const parsed = extractJson(text);
    for (const k of sections) aiCount += applyPicks(k, parsed?.[k]?.picks);
    console.log(`analyze-picks: Gemini (${model}) batched, AI picks applied: ${aiCount}`);
  } else {
    for (const key of sections) {
      const items = data.sections[key]?.items || [];
      if (!items.length) continue;
      try {
        const { text, model } = await callGemini(buildPrompt(key, items), apiKey, timeoutMs);
        const parsed = extractJson(text);
        const n = applyPicks(key, parsed?.picks);
        aiCount += n;
        console.log(`analyze-picks: ${key} via ${model}, AI picks applied: ${n}`);
      } catch (e) {
        // One failed section usually means the key / network is down for all
        // of them — stop here instead of burning minutes on the rest.
        console.log(`analyze-picks: ${key} failed, stopping AI analysis:`, String(e).slice(0, 120));
        break;
      }
      await sleep(1000); // stay well under free-tier RPM
    }
  }

  // One-sentence summaries for economy/world news (only if AI picks worked).
  if (aiCount > 0) try {
    const newsItems = [...(data.sections?.economy?.items || []), ...(data.sections?.world?.items || [])];
    if (newsItems.length) {
      const prompt = `아래 연합뉴스 제목 40개를 각각 40자 이내 한국어 한 문장으로 요약해주세요. 제목에 없는 내용을 지어내지 마세요. JSON만 출력하세요. 형식: {"summaries":["요약1","요약2",...]} 제목 순서와 개수를 그대로 유지하세요.\n${newsItems.slice(0, 40).map((h, i) => `${i + 1}. ${h.title}`).join('\n')}`;
      const { text } = await callGemini(prompt, apiKey, timeoutMs);
      const parsed = extractJson(text);
      (parsed?.summaries || []).forEach((s, i) => { if (newsItems[i] && s) newsItems[i].summary = trunc(s, 40); });
    }
  } catch (e) { console.log('analyze-picks: news summaries skipped:', String(e).slice(0, 120)); }

  if (aiCount > 0) data.picksSource = 'gemini';

  // Gemini-picked related stocks for economy/world headlines. Independent
  // of the picks above: runs even if picks failed. Any failure keeps the
  // rule-based related stocks already in the data; changePct for symbols
  // outside the section-1 universe is filled in by the caller (fetch-data
  // / api/data.js) from live quotes.
  let relatedCount = 0;
  try {
    relatedCount = await analyzeRelated(data, apiKey, { timeoutMs, batchAll });
    if (relatedCount > 0) console.log(`analyze-picks: AI related stocks applied to ${relatedCount} headlines`);
  } catch (e) { console.log('analyze-picks: related stocks skipped:', String(e).slice(0, 120)); }
  return aiCount + relatedCount;
}

// Validate + apply Gemini's related-stock picks for one news section.
// aiItems: [{n: 1-based headline number, stocks: [{symbol, reason}]}].
// `offset` is the headline-number base for the section (0 per-section,
// 20 for world in a combined 1-40 call). Only symbols in the candidate
// universe are kept; anything invented is dropped. Headlines with no
// valid pick keep their rule-based relatedStocks. Returns the number of
// headlines that got AI related stocks. Pure function — unit-tested.
function applyRelated(data, aiItems, key, offset = 0) {
  const items = data.sections?.[key]?.items || [];
  if (!items.length || !Array.isArray(aiItems)) return 0;
  // Quotes already known from the section-1/2 universes (Korean from Naver,
  // US from Yahoo): price + changePct + currency. Symbols outside those
  // universes get changePct/price filled in later by the caller
  // (fillRelatedQuotes in fetch-data.js / api/data.js).
  const quoteBySymbol = new Map([...(data.sections?.krStocks?.items || []), ...(data.sections?.usStocks?.items || [])]
    .map((q) => [q.symbol, q]));
  let applied = 0;
  for (const it of aiItems) {
    const idx = Number(it.n) - 1 - offset;
    if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) continue;
    const seen = new Set(); const out = [];
    for (const s of (Array.isArray(it.stocks) ? it.stocks : [])) {
      const cand = RELATED_BY_SYMBOL[s?.symbol];
      if (!cand || seen.has(s.symbol)) continue; // drop invented / duplicate symbols
      seen.add(s.symbol);
      const q = quoteBySymbol.get(s.symbol);
      out.push({
        symbol: s.symbol, name: cand.name,
        changePct: q ? q.changePct : null,
        ...(q && q.price != null ? { price: q.price, currency: q.currency || (cand.market === 'US' ? 'USD' : 'KRW') } : { currency: cand.market === 'US' ? 'USD' : 'KRW' }),
        ...(s.reason ? { why: trunc(s.reason, 25) } : {}),
      });
      if (out.length >= 3) break;
    }
    if (out.length) { items[idx].relatedStocks = out; applied++; }
  }
  return applied;
}

async function analyzeRelated(data, apiKey, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const candText = RELATED_UNIVERSE.map((c) => `- ${c.name} (${c.symbol}) [${c.market === 'US' ? '미국, ' : ''}${c.themes.join(', ')}]`).join('\n');
  const buildPrompt = (heads) => `당신은 한국 주식 시장 분석가입니다. 아래 연합뉴스 제목마다, 관련이 깊은 주식을 최대 3개 골라주세요. 반드시 아래 후보 목록에 있는 종목만 고르세요. 목록에 없는 종목은 절대 쓰지 마세요. 관련이 약하면 빈 배열로 두세요. JSON만 출력하세요. 형식: {"items":[{"n":1,"stocks":[{"symbol":"종목코드","reason":"왜 관련 있는지 25자 이내 한국어 한 문장"}]}]} n은 제목 번호입니다.
후보 종목은 한국 주식 87개와 미국 주식 38개입니다. 국내 경제 기사에는 한국 주식을, 세계 뉴스에는 관련이 깊은 미국 주식(예: 미국 AI·반도체 기사면 엔비디아·AMD, 미국 금리 기사면 JP모건, 미국 방산 기사면 RTX·록히드마틴)도 골라주세요. 한국 종목과 직접 관련이 없는 세계 뉴스에는 억지로 한국 종목을 붙이지 말고, 관련 있는 미국 종목을 고르세요.
후보 종목 (이름, 코드, 테마 — [미국] 표시는 미국 주식):
${candText}
제목:
${heads.map((h, i) => `${i + 1}. ${h.title}`).join('\n')}`;
  if (opts.batchAll) {
    // api/data.js: one call for both sections (serverless time limit).
    const heads = [...(data.sections?.economy?.items || []), ...(data.sections?.world?.items || [])];
    if (!heads.length) return 0;
    const { text, model } = await callGemini(buildPrompt(heads), apiKey, timeoutMs);
    const parsed = extractJson(text);
    const items = parsed?.items || [];
    const applied = applyRelated(data, items.filter((it) => Number(it.n) <= 20), 'economy', 0)
      + applyRelated(data, items.filter((it) => Number(it.n) > 20), 'world', 20);
    console.log(`analyze-picks: related batched via ${model}, headlines with AI related stocks: ${applied}`);
    return applied;
  }
  let applied = 0;
  for (const key of ['economy', 'world']) {
    const items = data.sections?.[key]?.items || [];
    if (!items.length) continue;
    try {
      const { text, model } = await callGemini(buildPrompt(items), apiKey, timeoutMs);
      const parsed = extractJson(text);
      const n = applyRelated(data, parsed?.items, key, 0);
      applied += n;
      console.log(`analyze-picks: related ${key} via ${model}, headlines with AI related stocks: ${n}`);
    } catch (e) {
      console.log(`analyze-picks: related ${key} failed:`, String(e).slice(0, 120));
      if (e.fatal) throw e; // bad key: the other section would fail the same way
    }
    await sleep(1000); // stay well under free-tier RPM
  }
  return applied;
}

async function main() {
  const outPath = process.argv[2] || 'public/data.json';
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) { console.log('analyze-picks: no GEMINI_API_KEY, keeping rule-based picks'); return; }
  let data;
  try { data = JSON.parse(fs.readFileSync(outPath, 'utf8')); }
  catch (e) { console.error('analyze-picks: cannot read', outPath, String(e)); return; } // exit 0: keep existing file
  try {
    const n = await analyzePicks(data, apiKey);
    if (n > 0) { fs.writeFileSync(outPath, JSON.stringify(data, null, 2)); console.log(`analyze-picks: wrote ${outPath} with ${n} AI items (picks + related stocks)`); }
    else console.log('analyze-picks: Gemini returned no usable picks, keeping rule-based picks');
  } catch (e) {
    console.log('analyze-picks: Gemini failed, keeping rule-based picks:', String(e).slice(0, 200));
    // Deliberately exit 0: the daily refresh must not fail because AI did.
  }
}
if (require.main === module) main();
module.exports = { analyzePicks, analyzeRelated, applyRelated, MODELS };
