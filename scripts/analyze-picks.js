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
//   ever used). Every headline gets exactly 3 picks (2026-12-12 user
//   request; the model used to return just 1): strongest direct link
//   first, then further direct/indirect links, and where there is no
//   direct link the model analyzes indirect impact
//   (sector sensitivity, supply chain, consumption, rates/FX, policy)
//   and marks it '간접 영향: ...' in the reason so readers are not misled.
//   US stocks are expected for world news; prices for US picks come
//   from Yahoo Finance. The rule-based keyword map remains only as the
//   safety net when Gemini returns nothing for a headline.
// Env: GEMINI_API_KEY, GROQ_API_KEY and/or MISTRAL_API_KEY (at least
// one), GEMINI_MODEL / GROQ_MODEL / MISTRAL_MODEL optional overrides.
// Gemini is tried first; when its free quota is exhausted (429) or
// models are overloaded (503) Groq takes over, and Mistral is the
// third fallback (added 2026-12-16 after Groq cut its free tier to
// 100 req/day on 2026-12-14). Same prompts and validation for all.
// picksSource becomes 'gemini', 'groq' or 'mistral' depending on which
// provider actually wrote the picks. No key for a provider = skipped.
// No dependencies, Node 18+ (global fetch).
const fs = require('fs');
const { RELATED_UNIVERSE, RELATED_BY_SYMBOL } = require('./related-universe');
const { validKeywords } = require('./today-keywords');
const { ruleBriefing, isMetaHeadline } = require('./market-context');

const DEFAULT_MODELS = [
  // 2026-12-12: gemini-3.5-flash-lite is the only model verified to answer
  // for this key (runs #4-#7 all went through it; flash-latest and
  // 3.8-flash failed before it every time, most likely their tiny free
  // quota). Try the proven model first so a run does not burn attempts
  // (and 4s rate-limit sleeps) on models that never answer. The 2.5
  // models are REMOVED: they 404 for newly created keys (verified
  // 2026-12-11, and again in run #7 where the chain fell through to
  // gemini-2.5-flash-lite and reported only that 404, masking the real
  // failures of the models tried before it).
  'gemini-3.5-flash-lite', // current Flash-Lite, free tier — proven for this key
  'gemini-flash-latest',   // alias: always the current Flash model
  'gemini-3.8-flash',      // current Flash, free tier
  'gemini-3-flash-preview', // preview Flash, free tier
];
const MODELS = (process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL, ...DEFAULT_MODELS] : DEFAULT_MODELS)
  .filter((m, i, a) => m && a.indexOf(m) === i);
const ENDPOINT = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Try each model in order (skipping `exclude`). Every failed attempt is
// logged with its model + HTTP status / reason, and the final error
// summarizes ALL attempts — never just the last one, which used to hide
// why the working models failed behind a dead model's 404. The API key
// is never logged.
async function callGemini(prompt, apiKey, timeoutMs = 15000, exclude = []) {
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.3, maxOutputTokens: 16384, responseMimeType: 'application/json' },
  };
  const failures = [];
  for (const model of MODELS) {
    if (exclude.includes(model)) continue;
    let t;
    try {
      const c = new AbortController();
      t = setTimeout(() => c.abort(), timeoutMs); // 본문 읽기까지 타임아웃 유지 (헤더 후 해제하면 본문 정체 시 무한 대기)
      const r = await fetch(`${ENDPOINT(model)}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: c.signal,
      });
      // 400/401/403 = bad key or bad request: another model will not fix it.
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        const detail = (await r.text().catch(() => '')).slice(0, 200);
        const e = new Error(`Gemini auth/request error HTTP ${r.status} on ${model}: ${detail}`);
        e.fatal = true; throw e;
      }
      if (!r.ok) {
        const detail = (await r.text().catch(() => '')).slice(0, 200);
        failures.push(`${model}: HTTP ${r.status} ${detail}`.trim());
        console.log(`analyze-picks: ${model} failed: HTTP ${r.status}`, detail);
        if (r.status === 429) await sleep(4000); // rate limited: brief pause, try next model
        continue;
      }
      const j = await r.json();
      const cand = j?.candidates?.[0];
      const text = cand?.content?.parts?.map((p) => p.text || '').join('');
      if (!text) {
        const why = cand?.finishReason || j?.promptFeedback?.blockReason || 'no candidate';
        failures.push(`${model}: empty response (${why})`);
        console.log(`analyze-picks: ${model} returned empty response (${why})`);
        continue;
      }
      if (cand.finishReason && cand.finishReason !== 'STOP') {
        console.log(`analyze-picks: ${model} finishReason=${cand.finishReason} (response may be truncated)`);
      }
      return { text, model, provider: 'gemini', finishReason: cand.finishReason };
    } catch (e) {
      if (e.fatal) throw e;
      const why = e.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : String(e.message || e).slice(0, 200);
      failures.push(`${model}: ${why}`);
      console.log(`analyze-picks: ${model} failed: ${why}`);
    } finally { clearTimeout(t); }
  }
  throw new Error(`all Gemini models failed [${failures.join(' | ')}]`);
}

// Groq fallback provider (free tier, no card; OpenAI-compatible API).
// Model IDs verified 2026-12-12 against Groq docs/deprecations:
// llama-3.3-70b-versatile and llama-3.1-8b-instant were SHUT DOWN
// 2026-08-16 — do not re-add them. Current production chain:
// gpt-oss-120b (strongest; free 1K req/day, 200K tokens/day, 8K
// tokens/min) → qwen3.6-27b (named Llama-70B replacement) →
// gpt-oss-20b (fastest). Each model has its own free quota bucket, so
// falling through the chain also escapes a per-model 429.
const GROQ_DEFAULT_MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.6-27b', 'openai/gpt-oss-20b'];
const GROQ_MODELS = (process.env.GROQ_MODEL ? [process.env.GROQ_MODEL, ...GROQ_DEFAULT_MODELS] : GROQ_DEFAULT_MODELS)
  .filter((m, i, a) => m && a.indexOf(m) === i);
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

// Same contract as callGemini: returns {text, model: 'groq/<id>',
// provider: 'groq'} or throws (fatal=true on auth errors). The API key
// is never logged.
async function callGroq(prompt, apiKey, timeoutMs = 15000, exclude = []) {
  const failures = [];
  for (const model of GROQ_MODELS) {
    if (exclude.includes(`groq/${model}`)) continue;
    // JSON mode + low reasoning effort where supported; if a model
    // rejects those fields (HTTP 400), retry once with a minimal body.
    const bodies = [
      {
        model, messages: [{ role: 'user', content: prompt }],
        temperature: 0.3, max_completion_tokens: 8192,
        response_format: { type: 'json_object' },
        ...(model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      },
      { model, messages: [{ role: 'user', content: prompt }], temperature: 0.3, max_completion_tokens: 8192 },
    ];
    let done = false;
    for (let b = 0; b < bodies.length && !done; b++) {
      let t;
      try {
        const c = new AbortController();
        t = setTimeout(() => c.abort(), timeoutMs); // 본문 읽기까지 타임아웃 유지 (헤더 후 해제하면 본문 정체 시 무한 대기)
        const r = await fetch(GROQ_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(bodies[b]), signal: c.signal,
        });
        if (r.status === 401 || r.status === 403) {
          const detail = (await r.text().catch(() => '')).slice(0, 200);
          const e = new Error(`Groq auth error HTTP ${r.status} on groq/${model}: ${detail}`);
          e.fatal = true; throw e;
        }
        if (r.status === 400 && b === 0) {
          const detail = (await r.text().catch(() => '')).slice(0, 200);
          console.log(`analyze-picks: groq/${model} HTTP 400 (${detail}), retrying with minimal body`);
          continue;
        }
        if (!r.ok) {
          const detail = (await r.text().catch(() => '')).slice(0, 200);
          failures.push(`groq/${model}: HTTP ${r.status} ${detail}`.trim());
          console.log(`analyze-picks: groq/${model} failed: HTTP ${r.status}`, detail);
          if (r.status === 429) await sleep(4000); // rate limited: brief pause, try next model
          done = true; continue;
        }
        const j = await r.json();
        const choice = j?.choices?.[0];
        const text = choice?.message?.content || '';
        if (!text) {
          const why = choice?.finish_reason || 'no choice';
          failures.push(`groq/${model}: empty response (${why})`);
          console.log(`analyze-picks: groq/${model} returned empty response (${why})`);
          done = true; continue;
        }
        if (choice.finish_reason && choice.finish_reason !== 'stop') {
          console.log(`analyze-picks: groq/${model} finish_reason=${choice.finish_reason} (response may be truncated)`);
        }
        return { text, model: `groq/${model}`, provider: 'groq', finishReason: choice.finish_reason };
      } catch (e) {
        if (e.fatal) throw e;
        const why = e.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : String(e.message || e).slice(0, 200);
        failures.push(`groq/${model}: ${why}`);
        console.log(`analyze-picks: groq/${model} failed: ${why}`);
        done = true;
      } finally { clearTimeout(t); }
    }
  }
  throw new Error(`all Groq models failed [${failures.join(' | ')}]`);
}

// Mistral third fallback (free Experiment tier; OpenAI-compatible).
// Model IDs verified 2026-12-16: mistral-small-latest (Small 4) is the
// current everyday model; mistral-medium-latest still answers (marked
// deprecated, retires 2027-04-30); ministral-14b-latest is the cheap
// mid-size model. open-mistral-nemo was retired 2026-07-31 — do not
// re-add it. JSON mode: response_format {type:'json_object'}.
const MISTRAL_DEFAULT_MODELS = ['mistral-small-latest', 'mistral-medium-latest', 'ministral-14b-latest'];
const MISTRAL_MODELS = (process.env.MISTRAL_MODEL ? [process.env.MISTRAL_MODEL, ...MISTRAL_DEFAULT_MODELS] : MISTRAL_DEFAULT_MODELS)
  .filter((m, i, a) => m && a.indexOf(m) === i);
const MISTRAL_ENDPOINT = 'https://api.mistral.ai/v1/chat/completions';

// Same contract as callGroq: returns {text, model: 'mistral/<id>',
// provider: 'mistral'} or throws (fatal=true on auth errors). The API
// key is never logged.
async function callMistral(prompt, apiKey, timeoutMs = 15000, exclude = []) {
  const failures = [];
  for (const model of MISTRAL_MODELS) {
    if (exclude.includes(`mistral/${model}`)) continue;
    // JSON mode first; if a model rejects it (HTTP 400), retry once
    // with a minimal body (prompts already demand JSON-only output).
    const bodies = [
      {
        model, messages: [{ role: 'user', content: prompt }],
        temperature: 0.3, max_tokens: 8192,
        response_format: { type: 'json_object' },
      },
      { model, messages: [{ role: 'user', content: prompt }], temperature: 0.3, max_tokens: 8192 },
    ];
    let done = false;
    for (let b = 0; b < bodies.length && !done; b++) {
      let t;
      try {
        const c = new AbortController();
        t = setTimeout(() => c.abort(), timeoutMs); // 본문 읽기까지 타임아웃 유지 (헤더 후 해제하면 본문 정체 시 무한 대기)
        const r = await fetch(MISTRAL_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(bodies[b]), signal: c.signal,
        });
        if (r.status === 401 || r.status === 403) {
          const detail = (await r.text().catch(() => '')).slice(0, 200);
          const e = new Error(`Mistral auth error HTTP ${r.status} on mistral/${model}: ${detail}`);
          e.fatal = true; throw e;
        }
        if (r.status === 400 && b === 0) {
          const detail = (await r.text().catch(() => '')).slice(0, 200);
          console.log(`analyze-picks: mistral/${model} HTTP 400 (${detail}), retrying with minimal body`);
          continue;
        }
        if (!r.ok) {
          const detail = (await r.text().catch(() => '')).slice(0, 200);
          failures.push(`mistral/${model}: HTTP ${r.status} ${detail}`.trim());
          console.log(`analyze-picks: mistral/${model} failed: HTTP ${r.status}`, detail);
          if (r.status === 429) await sleep(4000); // rate limited: brief pause, try next model
          done = true; continue;
        }
        const j = await r.json();
        const choice = j?.choices?.[0];
        // content is normally a string; some models return chunk arrays.
        const raw = choice?.message?.content;
        const text = Array.isArray(raw) ? raw.map((c) => c?.text || '').join('') : (raw || '');
        if (!text) {
          const why = choice?.finish_reason || 'no choice';
          failures.push(`mistral/${model}: empty response (${why})`);
          console.log(`analyze-picks: mistral/${model} returned empty response (${why})`);
          done = true; continue;
        }
        if (choice.finish_reason && choice.finish_reason !== 'stop') {
          console.log(`analyze-picks: mistral/${model} finish_reason=${choice.finish_reason} (response may be truncated)`);
        }
        return { text, model: `mistral/${model}`, provider: 'mistral', finishReason: choice.finish_reason };
      } catch (e) {
        if (e.fatal) throw e;
        const why = e.name === 'AbortError' ? `timeout after ${timeoutMs}ms` : String(e.message || e).slice(0, 200);
        failures.push(`mistral/${model}: ${why}`);
        console.log(`analyze-picks: mistral/${model} failed: ${why}`);
        done = true;
      } finally { clearTimeout(t); }
    }
  }
  throw new Error(`all Mistral models failed [${failures.join(' | ')}]`);
}

// Provider state for one analysis run. Gemini first, Groq fallback.
// Once a provider fails on every model (quota exhausted, overloaded,
// bad key), it is marked down for the rest of the run so later sections
// go straight to the other provider instead of re-burning attempts and
// rate-limit sleeps (run #10 lost related stocks exactly this way).
function makeProviders(geminiKey, groqKey, mistralKey) {
  return {
    gemini: { key: geminiKey || null, down: false },
    groq: { key: groqKey || null, down: false },
    mistral: { key: mistralKey || null, down: false },
    used: new Set(),       // providers that returned text
    picksUsed: new Set(),  // providers whose picks were applied
  };
}
async function callAI(prompt, providers, timeoutMs = 15000, exclude = []) {
  const errors = [];
  let fatalCount = 0; let configured = 0;
  for (const [name, fn] of [['gemini', callGemini], ['groq', callGroq], ['mistral', callMistral]]) {
    const p = providers[name];
    if (!p.key) continue;
    configured++;
    if (p.down) { errors.push(`${name}: skipped (down this run)`); continue; }
    try {
      const r = await fn(prompt, p.key, timeoutMs, exclude);
      providers.used.add(name);
      return r;
    } catch (e) {
      p.down = true;
      if (e.fatal) fatalCount++;
      errors.push(`${name}: ${String(e.message || e).slice(0, 300)}`);
      console.log(`analyze-picks: ${name} unavailable for the rest of this run (${String(e.message || e).slice(0, 160)})`);
    }
  }
  const err = new Error(`all AI providers failed [${errors.join(' | ')}]`);
  // Fatal only when every configured provider rejected the key/request;
  // quota/overload failures keep per-section isolation (callers may
  // still apply whatever earlier sections got).
  err.fatal = configured > 0 && fatalCount === configured;
  throw err;
}

// Extract a JSON object from a model response. Tolerates markdown fences
// and truncated output (MAX_TOKENS): if the full text does not parse,
// cut back to the last complete element and close the open brackets, so
// the picks that did arrive are still usable instead of losing the lot.
function extractJson(text) {
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  if (start < 0) throw new Error('no JSON object in Gemini response');
  const body = cleaned.slice(start);
  try { return JSON.parse(body); } catch { /* fall through to repair */ }
  const end = body.lastIndexOf('}');
  if (end > 0) { try { return JSON.parse(body.slice(0, end + 1)); } catch { /* repair below */ } }
  // Repair: scan tracking strings/escapes and the bracket stack; remember
  // the last position where an element completed (a closing } or ]), then
  // truncate there and close whatever is still open.
  const stack = []; let inStr = false; let esc = false; let lastGood = -1; let stackAtGood = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') { stack.pop(); lastGood = i; stackAtGood = [...stack]; }
  }
  if (lastGood < 0) throw new Error('no complete JSON element in Gemini response');
  const closers = stackAtGood.reverse().map((c) => (c === '{' ? '}' : ']')).join('');
  return JSON.parse(body.slice(0, lastGood + 1) + closers);
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(n) || 50)));
const trunc = (s, n) => (s == null ? '' : String(s).slice(0, n));

// The model sometimes returns a Korean code without its .KS/.KQ suffix
// (or a name instead of a code), which used to make every pick miss its
// lookup and apply 0. Match leniently against the known universe only —
// anything that does not resolve to a real listed item is still dropped.
const stripSuffix = (s) => String(s || '').trim().replace(/\.(KS|KQ)$/i, '');
function lookup(map, byCode, byName, symbol, name) {
  if (symbol && map.has(symbol)) return map.get(symbol);
  const code = stripSuffix(symbol);
  if (code && byCode.has(code)) return byCode.get(code);
  if (name && byName.has(String(name).trim())) return byName.get(String(name).trim());
  return null;
}

async function analyzePicks(data, apiKey, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const providers = opts.providers || makeProviders(apiKey, opts.groqApiKey, opts.mistralApiKey);
  const batchAll = !!opts.batchAll; // api/data.js: one call for all sections (serverless time limit)
  const aiCall = opts.callAI || callAI; // 테스트에서 한도 소진 상황 주입용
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
symbol은 위 종목 목록의 코드(예: 005930.KS)를 그대로 쓰세요. 점수는 종목끼리 비교한 상대 점수입니다. tags는 '정책','반등 기대','실적','테마주','뉴스 재료','거래량 급증','상승 모멘텀','세계 동향' 중에서 고르세요. reason과 risk에는 없는 실적·뉴스를 지어내지 말고, 주어진 등락률·거래량·헤드라인에 근거해서 쓰세요.`;

  const applyPicks = (key, aiPicks) => {
    const sec = data.sections[key];
    if (!sec || !Array.isArray(aiPicks)) return 0;
    const bySymbol = new Map(sec.items.map((q) => [q.symbol, q]));
    const byCode = new Map(sec.items.map((q) => [stripSuffix(q.symbol), q]));
    const byName = new Map(sec.items.map((q) => [q.name, q]));
    const out = []; const seen = new Set();
    for (const p of aiPicks) {
      const q = lookup(bySymbol, byCode, byName, p.symbol, p.name);
      if (!q || seen.has(q.symbol)) continue; // model must not invent tickers
      seen.add(q.symbol);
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
    for (const old of (sec.picks || [])) if (!seen.has(old.symbol) && out.length < 20) out.push(old);
    sec.picks = out.slice(0, 20);
    return out.filter((p) => p.ai).length;
  };

  // 픽은 가장 뒤에 둡니다 (아래 우선순위 순서 참조). 한도가 모자라면
  // 픽이 규칙 신호로 떨어지고, 관련주·브리핑·키워드는 먼저 확보됩니다.
  const runPicks = async () => {
  let aiCount = 0;
  try {
  if (batchAll) {
    const allItems = sections.flatMap((k) => (data.sections[k]?.items || []).map((q) => ({ ...q, _section: k })));
    const prompt = `당신은 한국 주식 투자 정보를 요약하는 분석가입니다. 아래 4개 섹션의 종목 목록과 오늘의 뉴스 헤드라인을 보고, 섹션마다 내일 오를 '가능성'이 상대적으로 높은 종목을 골라주세요. 투자 권유가 아니며 상승을 보장하지 않습니다. 근거 없는 내용은 지어내지 마세요.
${sections.map((k) => `섹션 ${k}:\n${(data.sections[k]?.items || []).map((q) => `- ${q.name} (${q.symbol}): ${q.price ?? '확인 불가'}, ${q.changePct ?? '확인 불가'}%, 거래량 ${q.volume ?? '확인 불가'}`).join('\n')}`).join('\n')}
오늘의 뉴스 헤드라인:\n${headText}
JSON만 출력하세요. 형식: {"krStocks":{"picks":[...]},"usStocks":{"picks":[...]},"krEtfs":{"picks":[...]},"usEtfs":{"picks":[...]}} 각 picks 항목 형식: {"symbol":"종목코드","score":50~99,"tags":["태그"],"reason":"40자 이내 한 문장","risk":"60자 이내 한 문장","newsIndexes":[번호, 최대 2개]} symbol은 위 종목 목록의 코드를 그대로 쓰세요. tags는 '정책','반등 기대','실적','테마주','뉴스 재료','거래량 급증','상승 모멘텀','세계 동향' 중에서 고르세요.`;
    let exclude = [];
    for (let attempt = 0; attempt < 2 && aiCount === 0; attempt++) {
      const { text, model, provider } = await aiCall(prompt, providers, timeoutMs, exclude);
      const parsed = extractJson(text);
      let n = 0;
      for (const k of sections) n += applyPicks(k, parsed?.[k]?.picks);
      aiCount += n;
      if (n > 0) providers.picksUsed.add(provider);
      console.log(`analyze-picks: AI (${model}) batched, AI picks applied: ${aiCount}`);
      if (aiCount === 0) {
        console.log('analyze-picks: batched response applied 0 picks, excerpt:', text.slice(0, 200));
        exclude = [model]; // retry once with a different model
      }
    }
  } else {
    for (const key of sections) {
      const items = data.sections[key]?.items || [];
      if (!items.length) continue;
      try {
        let n = 0; let exclude = [];
        for (let attempt = 0; attempt < 2 && n === 0; attempt++) {
          const { text, model, provider } = await aiCall(buildPrompt(key, items), providers, timeoutMs, exclude);
          const parsed = extractJson(text);
          n = applyPicks(key, parsed?.picks);
          if (n > 0) providers.picksUsed.add(provider);
          console.log(`analyze-picks: ${key} via ${model}, AI picks applied: ${n}`);
          if (n === 0) {
            console.log(`analyze-picks: ${key} response applied 0 picks, excerpt:`, text.slice(0, 200));
            exclude = [model]; // retry once with a different model
          }
        }
        aiCount += n;
      } catch (e) {
        // One section failing must not abort the rest (run #7 lost
        // krEtfs/usEtfs this way). Only a fatal auth/request error —
        // which would fail identically everywhere — stops the loop.
        console.log(`analyze-picks: ${key} failed:`, String(e).slice(0, 300));
        if (e.fatal) break;
      }
      await sleep(1000); // stay well under free-tier RPM
    }
  }

  // One-sentence summaries for economy/world news (only if AI picks worked).
  // Batched (api/data.js, ~9s deadline): skip summaries so the keyword
  // extraction — the site's hero — gets its AI call within budget.
  if (aiCount > 0 && !batchAll) try {
    const newsItems = [...(data.sections?.economy?.items || []), ...(data.sections?.world?.items || [])];
    if (newsItems.length) {
      const prompt = `아래 연합뉴스 제목 40개를 각각 40자 이내 한국어 한 문장으로 요약해주세요. 제목에 없는 내용을 지어내지 마세요. JSON만 출력하세요. 형식: {"summaries":["요약1","요약2",...]} 제목 순서와 개수를 그대로 유지하세요.\n${newsItems.slice(0, 40).map((h, i) => `${i + 1}. ${h.title}`).join('\n')}`;
      const { text } = await aiCall(prompt, providers, timeoutMs);
      const parsed = extractJson(text);
      (parsed?.summaries || []).forEach((s, i) => { if (newsItems[i] && s) newsItems[i].summary = trunc(s, 40); });
    }
  } catch (e) { console.log('analyze-picks: news summaries skipped:', String(e).slice(0, 200)); }

  } catch (e) { console.log('analyze-picks: picks failed, keeping rule picks:', String(e).slice(0, 300)); }
  if (aiCount > 0) data.picksSource = providers.picksUsed.has('gemini') ? 'gemini' : providers.picksUsed.has('groq') ? 'groq' : 'mistral';
  return aiCount;
  };

  // AI 호출 우선순위 (2026-12-16 아침: 픽·키워드가 한도를 먼저 써서
  // 관련주가 경제 20×1개·세계 기본 삼총사로 굶었음):
  //   1) 관련주  2) 브리핑  3) 오늘의 키워드  4) 픽  5) 뉴스 요약(픽 안)
  // 한도가 중간에 소진되면 픽이 규칙 신호로 떨어지고, 앞 단계는 확보됩니다.
  let relatedCount = 0;
  try {
    relatedCount = await analyzeRelated(data, apiKey, { timeoutMs, batchAll, providers, callAI: opts.callAI });
    if (relatedCount > 0) console.log(`analyze-picks: AI related stocks applied to ${relatedCount} headlines`);
  } catch (e) { console.log('analyze-picks: related stocks skipped:', String(e).slice(0, 200)); }

  let briefingApplied = 0;
  try {
    briefingApplied = await analyzeBriefing(data, { timeoutMs, providers, callAI: opts.callAI });
  } catch (e) { console.log('analyze-picks: briefing skipped:', String(e).slice(0, 200)); }

  let keywordsApplied = 0;
  try {
    keywordsApplied = await analyzeKeywords(data, { timeoutMs, providers, callAI: opts.callAI });
  } catch (e) { console.log('analyze-picks: keywords skipped:', String(e).slice(0, 200)); }

  const aiCount = await runPicks();

  // 규칙 브리핑은 AI 픽 교체 전에 만들어져 주목 1위 이름이 어긋날 수
  // 있어요. 최종 픽 기준으로 다시 만듭니다 (AI 브리핑은 이름 없이 씀).
  if (!briefingApplied && data.briefing?.source === 'rule') {
    try { data.briefing = ruleBriefing(data); } catch { /* keep existing */ }
  }
  return aiCount + relatedCount + briefingApplied + keywordsApplied;
}

// 오늘의 키워드: extract TOP 5-7 keywords from today's 40 headlines.
// Plain-language why for beginners, related stocks only from the
// candidate universe (validated in today-keywords.js), observation
// language only. Returns 1 when applied, 0 when the rule fallback stays.
async function analyzeKeywords(data, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const providers = opts.providers || makeProviders(null, null);
  const heads = [...(data.sections?.economy?.items || []), ...(data.sections?.world?.items || [])];
  if (heads.length < 5) return 0;
  const candText = RELATED_UNIVERSE.map((c) => `- ${c.name} (${c.symbol}) [${c.market === 'US' ? '미국, ' : ''}${c.themes.join(', ')}]`).join('\n');
  const prompt = `당신은 주식 초보자에게 오늘의 경제를 쉽게 설명하는 편집자입니다. 아래 연합뉴스 제목 40개에서 오늘 가장 중요한 경제 키워드 후보를 7~9개 뽑아주세요. 비슷한 주제(예: 원유 가격과 유가 하락 전망)는 하나로 합치고, 연결 종목이 같은 키워드를 따로 만들지 마세요. 최종 카드 5~7개가 되도록 서로 다른 주제로 고르세요.
규칙:
- 키워드는 짧은 명사구로 쓰세요. 예: 반도체, 금리 인하, 원전 수출, 관세. 인사·행사 같은 경제와 무관한 제목은 무시하세요.
- why는 주식 초보자도 이해하게 쉬운 말 1~2문장으로, 왜 오늘 이 키워드가 뜨는지와 주식시장과 어떻게 연결되는지 설명하세요. 전문용어를 쓰면 바로 풀어주세요.
- 관련 종목은 반드시 아래 후보 목록에서만, 키워드마다 정확히 3개씩 고르세요. 목록에 없는 종목은 절대 쓰지 마세요. 직접 관련이 약하면 간접 영향을 분석하되 reason을 '간접 영향: '으로 시작하세요.
- 관찰·가능성 언어로만 쓰세요. 매수/매도 권유, 추천, 상승 보장, 단정 표현은 금지입니다. 제목에 없는 사실을 지어내지 마세요.
- heat는 오늘 주목도 1~100 상대 점수, headlineIndexes는 근거가 된 제목 번호(1~40)를 최대 3개 쓰세요.
JSON만 출력하세요. 형식: {"keywords":[{"keyword":"키워드","why":"쉬운 설명 1~2문장","heat":80,"stocks":[{"symbol":"종목코드","reason":"왜 연결되는지 40자 이내"}],"headlineIndexes":[1,5]}]}
후보 종목 (한국 87개 + 미국 38개, [미국] 표시는 미국 주식):
${candText}
제목:
${heads.slice(0, 40).map((h, i) => `${i + 1}. ${h.title}`).join('\n')}`;
  const { text, model, provider } = await (opts.callAI || callAI)(prompt, providers, timeoutMs);
  const items = validKeywords(extractJson(text), data);
  if (!items) {
    console.log(`analyze-picks: keywords via ${model} rejected (shape/language/symbols), keeping rule keywords, excerpt:`, text.slice(0, 200));
    return 0;
  }
  data.todayKeywords = { source: provider, items };
  console.log(`analyze-picks: keywords via ${model} applied: ${items.map((i) => i.keyword).join(', ')}`);
  return 1;
}

// Validate an AI briefing answer. Exactly a headline + 3 non-empty
// lines, observation language only — any buy/sell instruction or
// guaranteed-rise wording rejects the whole answer (rule briefing
// stays). Pure function — unit-tested.
function validBriefing(parsed) {
  const headline = trunc(parsed?.headline, 60).trim();
  const lines = (Array.isArray(parsed?.lines) ? parsed.lines : [])
    .map((l) => trunc(l, 110).trim()).filter(Boolean);
  if (!headline || lines.length !== 3) return null;
  const banned = /매수하세요|매도하세요|사세요|파세요|보장|반드시 오|확실히 오|수익률 보장/;
  if (banned.test(headline) || lines.some((l) => banned.test(l))) return null;
  return { headline, lines };
}

async function analyzeBriefing(data, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const providers = opts.providers || makeProviders(null, null);
  const ctx = (data.marketContext || [])
    .map((i) => `- ${i.label}: ${i.prefix || ''}${i.value}${i.suffix || ''} (전일대비 ${i.changePct == null ? '확인 불가' : i.changePct + '%'})`)
    .join('\n');
  // 메타 제목("[연합뉴스 이 시각 헤드라인]")은 근거에서 제외
  const eco = (data.sections?.economy?.items || []).filter((h) => !isMetaHeadline(h.title)).slice(0, 8).map((h) => `- ${h.title}`).join('\n');
  const world = (data.sections?.world?.items || []).filter((h) => !isMetaHeadline(h.title)).slice(0, 8).map((h) => `- ${h.title}`).join('\n');
  // 주목 1위 이름은 넣지 않습니다: 브리핑은 픽 교체 전에 쓰이므로
  // 이름이 최종 픽과 어긋날 수 있어요 (2026-12-16 KB금융 vs 삼성전자).
  // 주말(토·일)과 휴장일에는 국내 시장이 열리지 않으므로 "오늘 코스피 흐름"
  // 같은 표현이 틀립니다. 다음 거래일 기준으로 쓰게 합니다.
  const kstNow = new Date(Date.now() + 9 * 3600 * 1000);
  const kstDay = kstNow.getUTCDay();
  const kstDate = kstNow.toISOString().slice(0, 10);
  // 국내 증시 휴장일 (연말·신정). 새 휴장일이 오면 여기에 추가합니다.
  const MARKET_HOLIDAYS = new Set(['2026-12-31', '2027-01-01']);
  const isWeekend = kstDay === 0 || kstDay === 6 || MARKET_HOLIDAYS.has(kstDate);
  const weekendRule = isWeekend
    ? '\n- 오늘은 휴장일이라 국내 시장이 열리지 않습니다. "오늘 코스피 흐름", "오늘 장" 같은 표현을 쓰지 말고, 시장 영향은 "다음 거래일 흐름"으로 쓰세요. 국내 지수 숫자는 직전 거래일 종가입니다.'
    : '';
  const prompt = `당신은 한국 경제 뉴스를 아침에 3줄로 정리하는 편집자입니다. 아래 시장 지표와 헤드라인만 근거로 '오늘의 3줄 브리핑'을 써주세요.
규칙:
- 숫자는 아래에 주어진 것만 쓰세요. 없는 숫자를 지어내지 마세요.
- 관찰·가능성 언어로만 쓰세요. 매수/매도 권유, 상승 보장, 단정 표현은 금지입니다.
- 1줄: 간밤 미국장과 변동성(VIX 등) 흐름. 2줄: 환율·금리·유가와 국내 지수 중 오늘 가장 중요한 변수. 3줄: 오늘 확인할 뉴스·일정과 주목 종목 흐름.${weekendRule}
- 각 줄은 70자 이내 한국어 한 문장, headline은 30자 이내로 오늘 장의 핵심을 담으세요.
시장 지표:
${ctx || '(지표 확인 불가)'}
경제 헤드라인:
${eco}
세계 헤드라인:
${world}
JSON만 출력하세요. 형식: {"headline":"한 줄 제목","lines":["1줄","2줄","3줄"]}`;
  const { text, model, provider } = await (opts.callAI || callAI)(prompt, providers, timeoutMs);
  let briefing = validBriefing(extractJson(text));
  // 주말에 "오늘 코스피/오늘 장" 표현이 나오면 규칙 브리핑으로 대체
  if (briefing && isWeekend && /오늘\s*(코스피|코스닥|장|국내\s*시장)/.test([briefing.headline, ...briefing.lines].join(' '))) {
    console.log('analyze-picks: weekend briefing used today-market wording, keeping rule briefing');
    briefing = null;
  }
  if (!briefing) {
    console.log(`analyze-picks: briefing via ${model} rejected (shape/language), keeping rule briefing, excerpt:`, text.slice(0, 200));
    return 0;
  }
  data.briefing = { ...briefing, source: provider };
  console.log(`analyze-picks: briefing via ${model} applied`);
  return 1;
}

// Validate + apply AI related-stock picks for one news section.
// aiItems: [{n: 1-based headline number, stocks: [{symbol, reason}]}].
// `offset` is the headline-number base for the section (0 per-section,
// 20 for world in a combined 1-40 call). Only symbols in the candidate
// universe are kept; anything invented is dropped, duplicates dropped,
// capped at 3 per headline. opts.existing (Map idx -> AI picks already
// applied by an earlier call) turns this into a merge: new picks are
// appended to the existing ones, skipping symbols already picked, so a
// retry can top a headline up to 3. Headlines with no valid pick keep
// their rule-based relatedStocks. Returns {applied, indexes, counts}:
// applied/indexes = headlines that gained at least one pick in this
// call, counts = Map idx -> total AI picks after this call. Pure
// function — unit-tested.
const RELATED_BY_CODE = new Map(RELATED_UNIVERSE.map((c) => [stripSuffix(c.symbol), c]));
const RELATED_BY_NAME = new Map(RELATED_UNIVERSE.map((c) => [c.name, c]));
function applyRelatedDetailed(data, aiItems, key, offset = 0, opts = {}) {
  const items = data.sections?.[key]?.items || [];
  const indexes = new Set();
  const counts = new Map();
  if (!items.length || !Array.isArray(aiItems)) return { applied: 0, indexes, counts };
  // Quotes already known from the section-1/2 universes (Korean from Naver,
  // US from Yahoo): price + changePct + currency. Symbols outside those
  // universes get changePct/price filled in later by the caller
  // (fillRelatedQuotes in fetch-data.js / api/data.js).
  const quoteBySymbol = new Map([...(data.sections?.krStocks?.items || []), ...(data.sections?.usStocks?.items || [])]
    .map((q) => [q.symbol, q]));
  // AI picks already on a headline (from opts.existing, updated as this
  // call applies more, so duplicate n entries merge instead of replace).
  const current = new Map(opts.existing || []);
  let applied = 0;
  for (const it of aiItems) {
    const idx = Number(it.n) - 1 - offset;
    if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) continue;
    const before = current.get(idx) || [];
    if (before.length >= 3) continue;
    const seen = new Set(before.map((s) => s.symbol));
    const out = [...before];
    for (const s of (Array.isArray(it.stocks) ? it.stocks : [])) {
      const cand = RELATED_BY_SYMBOL[s?.symbol]
        || RELATED_BY_CODE.get(stripSuffix(s?.symbol))
        || (s?.name ? RELATED_BY_NAME.get(String(s.name).trim()) : null);
      if (!cand || seen.has(cand.symbol)) continue; // drop invented / duplicate symbols
      seen.add(cand.symbol);
      const q = quoteBySymbol.get(cand.symbol);
      out.push({
        symbol: cand.symbol, name: cand.name,
        changePct: q ? q.changePct : null,
        ...(q && q.price != null ? { price: q.price, currency: q.currency || (cand.market === 'US' ? 'USD' : 'KRW') } : { currency: cand.market === 'US' ? 'USD' : 'KRW' }),
        ...(s.reason ? { why: trunc(s.reason, 40) } : {}),
      });
      if (out.length >= 3) break;
    }
    if (out.length > before.length) {
      items[idx].relatedStocks = out;
      current.set(idx, out);
      counts.set(idx, out.length);
      if (!indexes.has(idx)) { applied++; indexes.add(idx); }
    }
  }
  return { applied, indexes, counts };
}
function applyRelated(data, aiItems, key, offset = 0) {
  return applyRelatedDetailed(data, aiItems, key, offset).applied;
}

async function analyzeRelated(data, apiKey, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  const providers = opts.providers || makeProviders(apiKey, opts.groqApiKey, opts.mistralApiKey);
  const candText = RELATED_UNIVERSE.map((c) => `- ${c.name} (${c.symbol}) [${c.market === 'US' ? '미국, ' : ''}${c.themes.join(', ')}]`).join('\n');
  // Every headline must get exactly 3 picks (2026-12-12 user request;
  // the earlier 1-3 prompt made the model return just 1 for almost
  // every headline): strongest direct link first, then further
  // direct/indirect links. Where there is no directly related stock,
  // the model analyzes indirect impact instead of returning an empty
  // list (which used to fall back to the default 삼성전자/SK하이닉스/현대차
  // trio for many headlines). Indirect links must be labeled
  // '간접 영향: ...' in the reason so readers do not mistake them for a
  // direct connection. Headlines that come back with fewer than 3 valid
  // picks get one focused retry asking only for the missing number,
  // excluding symbols already picked; a headline still short after the
  // retry keeps its 1-2 AI picks (never padded with the default trio),
  // and only a headline with no AI pick at all keeps the rule-based
  // relatedStocks.
  // heads: [{title, need, exclude: [names already picked]}]
  const buildPrompt = (heads, retry = false) => `당신은 한국 주식 시장 분석가입니다. 아래 연합뉴스 제목마다 관련 주식을 정확히 3개씩 반드시 골라주세요. 3개보다 적게 고르지 마세요. 어떤 제목도 빈 배열로 두지 마세요. 반드시 아래 후보 목록에 있는 종목만 고르세요. 목록에 없는 종목은 절대 쓰지 마세요. 같은 제목 안에서 같은 종목을 두 번 고르지 마세요.${retry ? '\n주의: 이전 응답에서 일부 제목의 종목 수가 부족했습니다. 아래 제목은 이미 일부 종목을 골랐으니, 제목 끝에 적힌 부족한 개수만큼만 추가로 고르세요. 이미 고른 종목은 다시 고르지 마세요.' : ''}
고르는 순서:
1. 제목에 회사·그룹·업종이 직접 나오면 그와 직접 관련된 종목을 가장 먼저 고르세요. reason에 직접 관련임을 솔직하게 쓰세요.
2. 나머지 칸은 다음으로 관련이 깊은 직접 관련 종목, 없으면 간접 영향 종목으로 채우세요. 간접 영향은 업종·테마 민감도, 공급망·고객사·원자재 가격, 소비·지역경제, 금리·환율·유가 노출, 정책 수혜·규제 비용, 시장 심리 중 제목과 가장 그럴듯하게 연결되는 경로로, 그 영향에 가장 민감할 종목을 고르세요. 예: 부동산·청약 기사면 건설·은행, 식품 신제품 기사면 식품·유통, 지역 행사 기사면 유통·여행·소비, 날씨·재해 기사면 보험·건설·에너지가 간접 영향 후보입니다.
3. 간접 영향으로 고른 종목은 reason을 반드시 '간접 영향: '으로 시작하세요. 직접 관련인 것처럼 쓰지 마세요. 없는 계약·실적·직접 관계를 지어내지 말고, 주가 상승을 단정하지 마세요. 간접 영향은 민감도 분석일 뿐 예측이 아닙니다. 종목마다 reason을 따로 쓰세요.
JSON만 출력하세요. 형식: {"items":[{"n":1,"stocks":[{"symbol":"종목코드","reason":"왜 관련 있는지 40자 이내 한국어 한 문장"}]}]} n은 제목 번호이며, 모든 제목 번호를 빠짐없이 한 번씩 포함하세요. symbol은 후보 목록의 코드(예: 005930.KS, NVDA)를 그대로 쓰세요.
후보 종목은 한국 주식 87개와 미국 주식 38개입니다. 국내 경제 기사에는 한국 주식을 우선 고르고, 세계 뉴스에는 관련이 깊은 미국 주식(예: 미국 AI·반도체 기사면 엔비디아·AMD, 미국 금리 기사면 JP모건, 미국 방산 기사면 RTX·록히드마틴)도 골라주세요. 한국 종목과 직접 관련이 없는 세계 뉴스에는 억지로 한국 종목을 붙이지 말고, 관련 있는 미국 종목을 고르세요. 다만 수출·환율 등으로 한국 종목이 더 민감하면 한국 종목을 골라도 됩니다.
후보 종목 (이름, 코드, 테마 — [미국] 표시는 미국 주식):
${candText}
제목:
${heads.map((h, i) => `${i + 1}. ${h.title}${retry ? ` (추가로 ${h.need}개만 고르세요${h.exclude.length ? `, 이미 고른 종목 ${h.exclude.join(', ')}은(는) 제외` : ''})` : ''}`).join('\n')}`;
  // Remap a retry response (numbered 1..subset.length) back to the
  // original headline numbers, dropping anything out of range.
  const remap = (aiItems, missing) => (Array.isArray(aiItems) ? aiItems : [])
    .filter((it) => Number.isInteger(Number(it.n)) && Number(it.n) >= 1 && Number(it.n) <= missing.length)
    .map((it) => ({ ...it, n: missing[Number(it.n) - 1] + 1 }));
  if (opts.batchAll) {
    // api/data.js: one call for both sections (serverless time limit),
    // plus one focused retry for headlines still short of 3 picks.
    const eco = data.sections?.economy?.items || [];
    const heads = [...eco, ...(data.sections?.world?.items || [])];
    if (!heads.length) return 0;
    const split = eco.length;
    const counts = new Map(); // global headline index -> AI picks so far
    let exclude = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const short = heads.map((_, i) => i).filter((i) => (counts.get(i) || 0) < 3);
      if (!short.length) break;
      try {
        const promptHeads = short.map((i) => ({
          title: heads[i].title,
          need: 3 - (counts.get(i) || 0),
          exclude: counts.get(i) ? heads[i].relatedStocks.map((s) => s.name) : [],
        }));
        const { text, model } = await (opts.callAI || callAI)(buildPrompt(promptHeads, attempt > 0), providers, timeoutMs, exclude);
        const parsed = extractJson(text);
        const items = remap(parsed?.items, short);
        const existingFor = (isEco) => new Map(short
          .filter((i) => counts.get(i) && (isEco ? i < split : i >= split))
          .map((i) => [isEco ? i : i - split, heads[i].relatedStocks]));
        const ecoRes = applyRelatedDetailed(data, items.filter((it) => Number(it.n) <= split), 'economy', 0, { existing: existingFor(true) });
        const worldRes = applyRelatedDetailed(data, items.filter((it) => Number(it.n) > split), 'world', split, { existing: existingFor(false) });
        for (const [idx, c] of ecoRes.counts) counts.set(idx, c);
        for (const [idx, c] of worldRes.counts) counts.set(idx + split, c);
        const gained = ecoRes.applied + worldRes.applied;
        const full = [...counts.values()].filter((c) => c >= 3).length;
        console.log(`analyze-picks: related batched via ${model}, headlines with AI related stocks: ${counts.size}/${heads.length} (full 3: ${full}, short ${heads.length - full})`);
        if (gained === 0) {
          console.log('analyze-picks: related batched response applied 0, excerpt:', text.slice(0, 200));
          exclude = [model]; // nothing applied: retry once with a different model
        }
        // Partial success: keep the proven model for the focused retry.
      } catch (e) {
        console.log('analyze-picks: related batched failed:', String(e).slice(0, 300));
        if (e.fatal) throw e;
        break; // keep whatever applied; the rest keep rule-based stocks
      }
    }
    return counts.size;
  }
  let applied = 0;
  for (const key of ['economy', 'world']) {
    const items = data.sections?.[key]?.items || [];
    if (!items.length) continue;
    const counts = new Map(); // headline index -> AI picks so far
    let exclude = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const short = items.map((_, i) => i).filter((i) => (counts.get(i) || 0) < 3);
      if (!short.length) break;
      try {
        const promptHeads = short.map((i) => ({
          title: items[i].title,
          need: 3 - (counts.get(i) || 0),
          exclude: counts.get(i) ? items[i].relatedStocks.map((s) => s.name) : [],
        }));
        const { text, model } = await (opts.callAI || callAI)(buildPrompt(promptHeads, attempt > 0), providers, timeoutMs, exclude);
        const parsed = extractJson(text);
        const existing = new Map(short.filter((i) => counts.get(i)).map((i) => [i, items[i].relatedStocks]));
        const res = applyRelatedDetailed(data, remap(parsed?.items, short), key, 0, { existing });
        for (const [idx, c] of res.counts) counts.set(idx, c);
        const full = [...counts.values()].filter((c) => c >= 3).length;
        console.log(`analyze-picks: related ${key} via ${model}, headlines with AI related stocks: ${counts.size}/${items.length} (full 3: ${full}, short ${items.length - full})`);
        if (res.applied === 0) {
          console.log(`analyze-picks: related ${key} response applied 0, excerpt:`, text.slice(0, 200));
          exclude = [model]; // nothing applied: retry once with a different model
        }
        // Partial success: keep the proven model for the focused retry.
      } catch (e) {
        // One section failing must not abort the rest; headlines still
        // missing after the retry keep their rule-based relatedStocks.
        console.log(`analyze-picks: related ${key} failed:`, String(e).slice(0, 300));
        if (e.fatal) throw e; // bad key: the other section would fail the same way
        break;
      }
    }
    applied += counts.size;
    await sleep(1000); // stay well under free-tier RPM
  }
  return applied;
}

async function main() {
  const outPath = process.argv[2] || 'public/data.json';
  const apiKey = process.env.GEMINI_API_KEY;
  const groqApiKey = process.env.GROQ_API_KEY;
  const mistralApiKey = process.env.MISTRAL_API_KEY;
  if (!apiKey && !groqApiKey && !mistralApiKey) { console.log('analyze-picks: no GEMINI_API_KEY, GROQ_API_KEY or MISTRAL_API_KEY, keeping rule-based picks'); return; }
  let data;
  try { data = JSON.parse(fs.readFileSync(outPath, 'utf8')); }
  catch (e) { console.error('analyze-picks: cannot read', outPath, String(e)); return; } // exit 0: keep existing file
  try {
    const n = await analyzePicks(data, apiKey, { groqApiKey, mistralApiKey });
    if (n > 0) { fs.writeFileSync(outPath, JSON.stringify(data, null, 2)); console.log(`analyze-picks: wrote ${outPath} with ${n} AI items (picks + related stocks)`); }
    else console.log('analyze-picks: AI returned no usable picks, keeping rule-based picks');
  } catch (e) {
    console.log('analyze-picks: AI failed, keeping rule-based picks:', String(e).slice(0, 300));
    // Deliberately exit 0: the daily refresh must not fail because AI did.
  }
}
if (require.main === module) main();
module.exports = { analyzePicks, analyzeRelated, analyzeBriefing, analyzeKeywords, validBriefing, applyRelated, extractJson, MODELS, GROQ_MODELS, MISTRAL_MODELS, makeProviders, callAI, callMistral };
