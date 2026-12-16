// api/data.js — Vercel Serverless Function (Node, no deps).
// GET /api/data -> fresh JSON from Naver (Korean stocks/ETFs, real market
// cap) with Yahoo Finance fallback, Yahoo for US stocks/ETFs, Yonhap RSS.
// No API keys. On live-source failure it returns { error, fallback:true }
// and the frontend falls back to public/data.json (daily GitHub Action snapshot).
// Successful responses are cached for 5 minutes (CDN s-maxage + in-memory
// memo + in-flight de-duplication) so repeated refresh presses share one
// AI run; see REFRESH_CACHE_TTL_MS below. Errors are never cached.
const { naverSection, naverQuotes } = require('../scripts/naver.js');
const { RELATED_BY_SYMBOL, isUsSymbol, KR_UNIVERSE, US_UNIVERSE } = require('../scripts/related-universe.js');
const { fetchKrFundamentals, buildDipItems, buildLongItems, DIP_METHOD, LONG_METHOD } = require('../scripts/screen-sections.js');
const { attachRelatedVideos } = require('../scripts/youtube.js');
const { fetchMarketContext, ruleBriefing } = require('../scripts/market-context.js');
const { fetchUsMarketCaps, applyUsMarketCaps } = require('../scripts/us-marketcap.js');
const { fetchSchedule } = require('../scripts/schedule.js');
const { attachInvestorFlow } = require('../scripts/investor-flow.js');
const { fetchSectors } = require('../scripts/sectors.js');
const { ruleKeywords } = require('../scripts/today-keywords.js');
const { fetchPopularKeywords } = require('../scripts/popular-keywords.js');
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; EconomicKeywordsBot/1.0)', Accept: 'application/json, text/xml, */*' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchText(url, ms = 8000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { headers: UA, signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); }
  finally { clearTimeout(t); }
}
async function quote(symbol, ko) {
  for (let a = 0; a < 2; a++) {
    try {
      const j = JSON.parse(await fetchText(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=10d&interval=1d`));
      const m = j?.chart?.result?.[0]?.meta, ind = j?.chart?.result?.[0]?.indicators?.quote?.[0];
      if (!m || m.regularMarketPrice == null) throw new Error('no price');
      const closes = (ind?.close || []).filter((v) => v != null), vols = (ind?.volume || []).filter((v) => v != null);
      const prev = closes.length >= 2 ? closes[closes.length - 2] : null;
      const price = m.regularMarketPrice;
      return { symbol, name: ko, price: Math.round(price), changePct: prev ? Math.round(((price - prev) / prev) * 10000) / 100 : (m.regularMarketChangePercent ?? null), volume: m.regularMarketVolume || vols[vols.length - 1] || null, avgVolume: vols.length > 1 ? Math.round(vols.slice(0, -1).reduce((x, y) => x + y, 0) / (vols.length - 1)) : null, marketCap: m.marketCap ?? null, tradingValue: (price != null && (m.regularMarketVolume || vols[vols.length - 1])) ? Math.round(price * (m.regularMarketVolume || vols[vols.length - 1])) : null, currency: m.currency || '' };
    } catch { await sleep(500); }
  }
  return null;
}
const U = {
  krStocks: [['005930.KS','삼성전자'],['000660.KS','SK하이닉스'],['005380.KS','현대차'],['000270.KS','기아'],['035420.KS','NAVER'],['035720.KS','카카오'],['051910.KS','LG화학'],['006400.KS','삼성SDI'],['068270.KS','셀트리온'],['207940.KS','삼성바이오로직스'],['005490.KS','POSCO홀딩스'],['012330.KS','현대모비스'],['055550.KS','신한지주'],['086790.KS','하나금융지주'],['105560.KS','KB금융'],['003670.KS','포스코퓨처엠'],['096770.KS','SK이노베이션'],['017670.KS','SK텔레콤'],['030200.KS','KT'],['042700.KS','한미반도체'],['247540.KS','에코프로비엠'],['086520.KS','에코프로'],['028260.KS','삼성물산'],['034730.KS','SK']],
  usStocks: [['AAPL','애플'],['MSFT','마이크로소프트'],['NVDA','엔비디아'],['AMZN','아마존'],['GOOGL','알파벳'],['META','메타'],['TSLA','테슬라'],['AVGO','브로드컴'],['AMD','AMD'],['NFLX','넷플릭스'],['JPM','JP모건'],['V','비자'],['MA','마스터카드'],['LLY','일라이릴리'],['COST','코스트코'],['WMT','월마트'],['ORCL','오라클'],['PLTR','팔란티어'],['MU','마이크론'],['AMAT','어플라이드 머티리얼스'],['QCOM','퀄컴'],['CRM','세일즈포스'],['ADBE','어도비']],
  krEtfs: [['069500.KS','KODEX 200'],['102110.KS','TIGER 200'],['122630.KS','KODEX 레버리지'],['252670.KS','KODEX 코스닥150레버리지'],['114800.KS','KODEX 인버스'],['229200.KS','KODEX 코스닥150'],['091160.KS','KODEX 반도체'],['091170.KS','KODEX 은행'],['069660.KS','KOSEF 200'],['148070.KS','TIGER 코스닥150'],['305540.KS','TIGER 2차전지TOP10'],['157450.KS','TIGER Fn반도체TOP10'],['381170.KS','TIGER 미국나스닥100'],['360750.KS','TIGER 미국S&P500'],['292050.KS','TIGER 미국배당다우존스'],['133690.KS','TIGER 미국달러선물레버리지'],['069610.KS','KODEX 코스닥150선물인버스'],['245360.KS','KODEX 미국S&P500'],['379780.KS','KODEX 미국나스닥100TR'],['153130.KS','KODEX 단기채권'],['102970.KS','KODEX 골드선물(H)'],['132030.KS','KODEX 자동차'],['117700.KS','KODEX 건설'],['139260.KS','TIGER 200 IT']],
  usEtfs: [['SPY','SPDR S&P 500'],['QQQ','Invesco QQQ'],['VOO','Vanguard S&P 500'],['IWM','iShares Russell 2000'],['DIA','SPDR Dow Jones'],['VTI','Vanguard Total Stock'],['ARKK','ARK Innovation'],['XLK','Technology Select'],['XLF','Financial Select'],['XLE','Energy Select'],['SMH','VanEck Semiconductor'],['SOXX','iShares Semiconductor'],['XLV','Health Care Select'],['XLU','Utilities Select'],['GLD','SPDR Gold'],['TLT','iShares 20+ Year Treasury'],['EEM','iShares MSCI Emerging'],['VEA','Vanguard FTSE Developed'],['SCHD','Schwab US Dividend'],['VGT','Vanguard Information Tech'],['IBIT','iShares Bitcoin Trust'],['BND','Vanguard Total Bond'],['XBI','SPDR S&P Biotech'],['KWEB','KraneShares CSI China Internet']],
};
function rss(xml) { const out=[]; for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) { const b=m[1]; const t=(x)=>{const y=b.match(new RegExp(`<${x}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${x}>`)); return y?y[1].trim():'';}; if(t('title')) out.push({title:t('title'),link:t('link'),pubDate:t('pubDate')}); } return out; }
async function section(key, sortBy) {
  const out=[]; for (let i=0;i<U[key].length;i+=6){ out.push(...await Promise.all(U[key].slice(i,i+6).map(([s,ko])=>quote(s,ko)))); await sleep(120); }
  const ok=out.filter(Boolean);
  if (sortBy==='marketCap') ok.sort((a,b)=>(b.marketCap??0)-(a.marketCap??0));
  if (sortBy==='volume') ok.sort((a,b)=>(b.volume??0)-(a.volume??0));
  if (sortBy==='tradingValue') ok.sort((a,b)=>((b.price??0)*(b.volume??0))-((a.price??0)*(a.volume??0)));
  const arr=ok.slice(0,20); arr.all=ok; return arr;
}
// Korean section: Naver first (real market cap), Yahoo fallback on any failure.
async function krSection(key, sortBy) {
  try {
    const n = await naverSection(U[key], sortBy);
    if (n.items.length) return { items: n.items, source: 'naver' };
  } catch { /* fall through to Yahoo */ }
  return { items: await section(key, sortBy), source: 'yahoo' };
}
function pick(q, headlines) {
  const ch=q.changePct??0, vr=q.avgVolume&&q.volume?q.volume/q.avgVolume:1;
  let score=Math.max(30,Math.min(98,Math.round(55+Math.min(25,Math.max(-15,ch*6))+Math.min(10,Math.max(0,(vr-1)*10)))));
  const news=headlines.filter(h=>h.title.includes(q.name)).slice(0,3); if(news.length) score=Math.min(98,score+5);
  const tags=[]; if(ch>=2)tags.push('상승 모멘텀'); if(vr>1.3)tags.push('거래량 급증'); if(news.length)tags.push('뉴스 재료'); if(!tags.length)tags.push('관심 종목');
  return {symbol:q.symbol,name:q.name,price:q.price,changePct:q.changePct,volume:q.volume,avgVolume:q.avgVolume??null,marketCap:q.marketCap??null,tradingValue:q.tradingValue??null,currency:q.currency||'',...(q.investorFlow?{investorFlow:q.investorFlow}:{}),score,tags,
    reason:`${q.name}은(는) 전일 대비 ${ch>=0?'+':''}${ch}%이며, 거래량은 평균 대비 ${vr?Math.round(vr*100)/100+'배':'확인 불가'}입니다.`+(news.length?` 관련 뉴스: ${news[0].title}`:''),
    risk:'뉴스 재료가 소멸하거나 시장 전체가 흔들리면 함께 떨어질 수 있습니다. 비중 조절이 필요합니다.', relatedNews:news};
}
// Refresh cache: many visitors pressing 새로고침 must not each trigger
// AI calls (Gemini/Groq free quota). Three layers, all 5 minutes:
//  1) Vercel CDN via Cache-Control s-maxage (see handler below),
//  2) in-memory memo per warm function instance,
//  3) in-flight de-duplication: concurrent presses on one instance
//     share a single build instead of starting parallel AI runs.
// Only successful (200) payloads are cached; errors are no-store so a
// transient failure never sticks for 5 minutes.
const REFRESH_CACHE_TTL_MS = 5 * 60 * 1000;
const REFRESH_CACHE_CONTROL = 'public, max-age=0, s-maxage=300, stale-while-revalidate=600';
let refreshMemo = null; // { at: epochMs, body: dataObject }
let refreshInflight = null; // Promise<{status, body}> shared by concurrent presses

async function buildData() {
  try {
    const [eco, world] = await Promise.all([
      fetchText('https://www.yna.co.kr/rss/economy.xml').then(rss).catch(()=>[]),
      fetchText('https://www.yna.co.kr/rss/international.xml').then(rss).catch(()=>[]),
    ]);
    const headlines=[...eco,...world];
    // Related YouTube videos (no API key), fetched in parallel with the
    // stock sections + Gemini below; failures leave relatedVideos empty
    // and the frontend shows a search link instead.
    const economyItems=eco.slice(0,20).map(h=>({...h,relatedVideos:[]}));
    const worldItems=world.slice(0,20).map(h=>({...h,relatedVideos:[]}));
    const ytPromise=attachRelatedVideos([...economyItems,...worldItems],{concurrency:8,timeoutMs:4000,deadlineMs:7000}).catch(()=>0);
    // Market context strip, fetched in parallel; failures omit items.
    const ctxPromise=fetchMarketContext().catch(()=>[]);
    const popularPromise=fetchPopularKeywords({timeoutMs:6000}).catch(()=>null);
    const sectorsPromise=Promise.race([fetchSectors({timeoutMs:5000}).catch(()=>null),new Promise(r=>setTimeout(()=>r(null),8000))]);
    const schedulePromise=Promise.race([fetchSchedule([...U.usStocks,...U.usEtfs].map(([s])=>s)).catch(()=>null),new Promise(r=>setTimeout(()=>r(null),15000))]);
    const usCapPromise=fetchUsMarketCaps([...U.usStocks,...U.usEtfs].map(([s])=>s).concat(US_UNIVERSE.map(x=>x.symbol)),{concurrency:12,timeoutMs:4000}).catch(()=>({}));
    // 저점/장기 스크리닝 후보 지표·시세 (겹쳐서 가져오고, 늦으면
    // 빈 섹션으로 두고 프론트엔드가 이전 data.json 값을 이어서 보여줍니다)
    const krFundPromise=fetchKrFundamentals(KR_UNIVERSE.map(x=>x.symbol),{concurrency:12,timeoutMs:4000}).catch(()=>({}));
    const krScreenQuotesPromise=naverQuotes(KR_UNIVERSE.map(x=>x.symbol)).catch(()=>({}));
    const usExtraPromise=Promise.all(US_UNIVERSE.filter(x=>!U.usStocks.some(([s])=>s===x.symbol)).map(async x=>[x.symbol,await quote(x.symbol,x.name)])).catch(()=>[]);
    const [kr,us,krE,usE] = await Promise.all([krSection('krStocks','marketCap'),section('usStocks','volume'),krSection('krEtfs','tradingValue'),section('usEtfs','volume')]);
    const usCaps=await usCapPromise; applyUsMarketCaps(us,usCaps); applyUsMarketCaps(usE,usCaps);
    if (!kr.items.length && !us.length) return { status: 502, body: { error: 'live sources unavailable', fallback: true } };
    const krItems = kr.items, krEItems = krE.items;
    const investorFlow=await attachInvestorFlow(krItems,{concurrency:10,timeoutMs:5000}).catch(()=>null);
    const krSourceName = (kr.source === 'naver' || krE.source === 'naver') ? 'naver' : 'yahoo';
    const krBy=Object.fromEntries(krItems.map(q=>[q.symbol,q]));
    const rel=(t)=>{const m={'반도체':['005930.KS','000660.KS','042700.KS'],'자동차':['005380.KS','000270.KS','012330.KS'],'배터리':['051910.KS','006400.KS','003670.KS'],'바이오':['068270.KS','207940.KS'],'금융':['105560.KS','055550.KS','086790.KS'],'인터넷':['035420.KS','035720.KS']}; for(const[k,v]of Object.entries(m)) if(t.includes(k)) return v.map(s=>krBy[s]).filter(Boolean).map(q=>({symbol:q.symbol,name:q.name,changePct:q.changePct})); return ['005930.KS','000660.KS','005380.KS'].map(s=>krBy[s]).filter(Boolean).map(q=>({symbol:q.symbol,name:q.name,changePct:q.changePct}));};
    for (const it of [...economyItems,...worldItems]) it.relatedStocks=rel(it.title);
    const screenSections=await Promise.race([(async()=>{
      const [krFund,krScreenQuotes,usExtra]=await Promise.all([krFundPromise,krScreenQuotesPromise,usExtraPromise]);
      const krItemBy=Object.fromEntries(krItems.map(q=>[q.symbol,q]));
      const krCandidates=KR_UNIVERSE.map(x=>{const q=krScreenQuotes[x.symbol]||krItemBy[x.symbol]||{};return{symbol:x.symbol,name:x.name,price:q.price??null,changePct:q.changePct??null,currency:'KRW',marketCap:q.marketCap??null,tradingValue:q.tradingValue??null,volume:q.volume??null,avgVolume:krItemBy[x.symbol]?.avgVolume??null,fund:krFund[x.symbol]||null};});
      const usQuoteBy=Object.fromEntries([...(us.all||us),...usExtra.map(([,q])=>q).filter(Boolean)].map(q=>[q.symbol,q]));
      const usCandidates=US_UNIVERSE.map(x=>{const q=usQuoteBy[x.symbol]||{};return{symbol:x.symbol,name:x.name,price:q.price??null,changePct:q.changePct??null,currency:'USD',marketCap:usCaps[x.symbol]?.marketCap??q.marketCap??null,tradingValue:q.tradingValue??null,volume:q.volume??null,avgVolume:q.avgVolume??null,fund:usCaps[x.symbol]?.fund||null};});
      const dipKr=buildDipItems(krCandidates,{isUs:false}), dipUs=buildDipItems(usCandidates,{isUs:true});
      const longKr=buildLongItems(krCandidates,{headlines}), longUs=buildLongItems(usCandidates,{headlines});
      return {
        dipKr:{title:'저점 근접 · 반등 관찰 (국장)',sort:'관찰 점수 상위',method:DIP_METHOD,screened:dipKr.screened,items:dipKr.items},
        dipUs:{title:'저점 근접 · 반등 관찰 (미장)',sort:'관찰 점수 상위',method:DIP_METHOD,screened:dipUs.screened,items:dipUs.items},
        longKr:{title:'장기 가치 관찰 (국장)',sort:'가치 점수 상위',method:LONG_METHOD,screened:longKr.screened,items:longKr.items},
        longUs:{title:'장기 가치 관찰 (미장)',sort:'가치 점수 상위',method:LONG_METHOD,screened:longUs.screened,items:longUs.items},
      };
    })().catch(()=>null),new Promise(r=>setTimeout(()=>r(null),12000))]);
    const emptyScreen=(title,method)=>({title,sort:'관찰 점수 상위',method,screened:0,items:[]});
    const data={generatedAt:new Date().toISOString(), generatedAtKST:new Date(Date.now()+9*3600e3).toISOString().replace('T',' ').slice(0,19)+' KST',
      picksSource:'rule',
      sources:{stocks: krSourceName === 'naver' ? '네이버 증권 (국내주식·ETF) / Yahoo Finance (해외주식·ETF)' : 'Yahoo Finance (query1.finance.yahoo.com)', news:'연합뉴스 RSS (yna.co.kr/rss/economy.xml, international.xml)',youtube:'YouTube 검색 (관련 영상, 키 없음)'},
      sections:{
        krStocks:{title:'오늘의 국내주식(국장)',sort:'시가총액 상위',orderingNote: kr.source === 'naver' ? '네이버 증권 실시간 시세 기준 시가총액 상위 20개입니다.' : 'Yahoo 차트 응답에는 시가총액이 없어, 대형주 유니버스 안에서 시총이 확인되는 종목 순으로 정렬하고 나머지는 유니버스 순서를 유지합니다.',items:krItems,picks:krItems.map(q=>pick(q,headlines)).sort((a,b)=>b.score-a.score)},
        usStocks:{title:'오늘의 해외주식(미장)',sort:'거래량 상위',items:us,picks:us.map(q=>pick(q,headlines)).sort((a,b)=>b.score-a.score)},
        krEtfs:{title:'오늘의 ETF(국장)',sort:'거래대금 상위',items:krEItems,picks:krEItems.map(q=>pick(q,headlines)).sort((a,b)=>b.score-a.score)},
        usEtfs:{title:'오늘의 ETF(미장)',sort:'거래량 상위',items:usE,picks:usE.map(q=>pick(q,headlines)).sort((a,b)=>b.score-a.score)},
        dipKr:screenSections?.dipKr||emptyScreen('저점 근접 · 반등 관찰 (국장)',DIP_METHOD),
        dipUs:screenSections?.dipUs||emptyScreen('저점 근접 · 반등 관찰 (미장)',DIP_METHOD),
        longKr:screenSections?.longKr||emptyScreen('장기 가치 관찰 (국장)',LONG_METHOD),
        longUs:screenSections?.longUs||emptyScreen('장기 가치 관찰 (미장)',LONG_METHOD),
        economy:{title:'오늘의 경제키워드',items:economyItems},
        world:{title:'오늘의 세계주요뉴스',items:worldItems},
      },
      note: krSourceName === 'naver' ? '가격·등락률은 네이버 증권(국내주식·ETF)·Yahoo Finance(해외주식·ETF) 기준, 뉴스 제목은 연합뉴스 RSS 기준입니다. 내일 주목은 가능성 신호이며 상승을 보장하지 않습니다.' : '가격·등락률은 Yahoo Finance 기준, 뉴스 제목은 연합뉴스 RSS 기준입니다. 내일 주목은 가능성 신호이며 상승을 보장하지 않습니다.'};
    // Market strip + rule briefing; the AI call below overwrites the
    // briefing when it succeeds within the deadline. (Scorecard/archive
    // live in the daily data.json; the frontend keeps showing those
    // after a manual refresh.)
    data.marketContext = await ctxPromise;
    data.briefing = ruleBriefing(data);
    // 오늘의 키워드 (규칙 예비): AI가 성공하면 analyzePicks가 덮어씁니다.
    try { data.todayKeywords = ruleKeywords(data); } catch { /* keyword tab falls back to headlines */ }
    const ruleKeywordsBackup = data.todayKeywords;
    data.investorFlow = investorFlow;
    data.sectors = await sectorsPromise;
    data.schedule = await schedulePromise;
    // 오늘의 인기 키워드: 늦으면 빈 목록으로 두고 프론트엔드가
    // 이전 data.json 값을 이어서 보여줍니다 (preserveDaily).
    data.popularKeywords = await Promise.race([popularPromise, new Promise(r=>setTimeout(()=>r(null),8000))])
      || { google: [], youtube: [], source: { google: null, youtube: null }, generatedAt: null };
    // Optional AI picks: one batched AI call for all 4 sections
    // (Gemini → Groq → Mistral fallback chain).
    // Any failure / timeout / missing key keeps the rule-based picks above.
    const ruleRelated = { economy: data.sections.economy.items.map((h) => h.relatedStocks), world: data.sections.world.items.map((h) => h.relatedStocks) };
    if (process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.MISTRAL_API_KEY) {
      try {
        const { analyzePicks } = require('../scripts/analyze-picks.js');
        const deadline = Promise.race([
          analyzePicks(data, process.env.GEMINI_API_KEY, { batchAll: true, timeoutMs: 12000, groqApiKey: process.env.GROQ_API_KEY, mistralApiKey: process.env.MISTRAL_API_KEY }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('ai timeout')), 30000)),
        ]);
        await deadline;
      } catch (e) { /* keep rule-based picks */ }
    }
    // Fill changePct/price for Gemini-picked related stocks (Naver batch
    // first for Korean symbols only, Yahoo per-symbol for US symbols and
    // anything Naver missed); drop unquotable symbols, restore the
    // rule-based list for headlines left empty. No-op on no-key runs.
    try {
      const need = new Set();
      for (const key of ['economy', 'world']) for (const it of data.sections[key].items) for (const s of (it.relatedStocks || [])) if (s.changePct == null && s.symbol) need.add(s.symbol);
      for (const kw of (data.todayKeywords?.items || [])) for (const s of (kw.relatedStocks || [])) if (s.changePct == null && s.symbol) need.add(s.symbol);
      if (need.size) {
        const quotes = {};
        const krNeed = [...need].filter((s) => !isUsSymbol(s));
        try { if (krNeed.length) Object.assign(quotes, await naverQuotes(krNeed)); } catch { /* Yahoo fallback below */ }
        const missing = [...need].filter((s) => !quotes[s]);
        for (let i = 0; i < missing.length; i += 6) {
          await Promise.all(missing.slice(i, i + 6).map(async (s) => { const q = await quote(s, RELATED_BY_SYMBOL[s]?.name || s); if (q) quotes[s] = q; }));
        }
        for (const key of ['economy', 'world']) {
          data.sections[key].items.forEach((it, idx) => {
            const kept = (it.relatedStocks || []).filter((s) => {
              if (quotes[s.symbol]) {
                s.changePct = quotes[s.symbol].changePct;
                if (quotes[s.symbol].price != null) s.price = quotes[s.symbol].price;
                s.currency = quotes[s.symbol].currency || (isUsSymbol(s.symbol) ? 'USD' : 'KRW');
                return true;
              }
              return s.changePct != null;
            });
            it.relatedStocks = kept.length ? kept : ruleRelated[key][idx];
          });
        }
        (data.todayKeywords?.items || []).forEach((kw, idx) => {
          const kept = (kw.relatedStocks || []).filter((s) => {
            if (quotes[s.symbol]) {
              s.changePct = quotes[s.symbol].changePct;
              if (quotes[s.symbol].price != null) s.price = quotes[s.symbol].price;
              s.currency = quotes[s.symbol].currency || (isUsSymbol(s.symbol) ? 'USD' : 'KRW');
              return true;
            }
            return s.changePct != null;
          });
          kw.relatedStocks = kept.length ? kept : (ruleKeywordsBackup?.items?.[idx]?.relatedStocks || []);
        });
      }
    } catch { /* keep whatever related stocks are already there */ }
    try { await ytPromise; } catch { /* relatedVideos stay empty; frontend shows search link */ }
    // 키워드 카드 영상 보강: 규칙 키워드는 영상 수집 전에 만들어졌을 수 있어요.
    try {
      const heads = [...data.sections.economy.items, ...data.sections.world.items];
      for (const kw of (data.todayKeywords?.items || [])) {
        if ((kw.relatedVideos || []).length) continue;
        const titles = new Set((kw.headlines || []).map(h => h.title));
        const seen = new Set(); const vids = [];
        for (const h of heads) if (titles.has(h.title)) for (const v of (h.relatedVideos || [])) {
          if (v?.videoId && !seen.has(v.videoId) && vids.length < 3) { seen.add(v.videoId); vids.push(v); }
        }
        kw.relatedVideos = vids;
      }
    } catch { /* videos optional on keyword cards */ }
    return { status: 200, body: data };
  } catch (e) { return { status: 502, body: { error: String(e), fallback: true } }; }
}

let buildImpl = buildData; // swapped only by tests

module.exports = async (req, res) => {
  try {
    const now = Date.now();
    if (refreshMemo && now - refreshMemo.at < REFRESH_CACHE_TTL_MS) {
      res.setHeader('Cache-Control', REFRESH_CACHE_CONTROL);
      res.setHeader('Age', String(Math.floor((now - refreshMemo.at) / 1000)));
      res.setHeader('X-Refresh-Cache', 'memo');
      return res.status(200).json(refreshMemo.body);
    }
    if (!refreshInflight) {
      refreshInflight = buildImpl()
        .then((result) => {
          if (result.status === 200) refreshMemo = { at: Date.now(), body: result.body };
          return result;
        })
        .finally(() => { refreshInflight = null; });
    }
    const result = await refreshInflight;
    if (result.status === 200) {
      // s-maxage: Vercel's CDN caches this for 5 minutes and serves
      // later refresh presses without invoking the function (no AI).
      // max-age=0 keeps browsers revalidating so they see the CDN copy.
      // stale-while-revalidate lets the CDN serve the recent result
      // while one background revalidation runs after the 5 minutes.
      res.setHeader('Cache-Control', REFRESH_CACHE_CONTROL);
      res.setHeader('X-Refresh-Cache', 'miss');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }
    return res.status(result.status).json(result.body);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: String(e), fallback: true });
  }
};

// Test hooks (not used in production): seed/inspect the memo and swap
// the builder so header behaviour can be verified without live sources.
module.exports._test = {
  TTL_MS: REFRESH_CACHE_TTL_MS,
  CACHE_CONTROL: REFRESH_CACHE_CONTROL,
  setMemo(body, at = Date.now()) { refreshMemo = { at, body }; },
  clear() { refreshMemo = null; refreshInflight = null; },
  setBuilder(fn) { buildImpl = fn || buildData; },
};
