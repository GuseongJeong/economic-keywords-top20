// api/refresh.js — Vercel Cron target (daily 23:00 UTC = 08:00 KST, see vercel.json).
// Vercel serverless functions have no persistent storage, so this endpoint
// cannot by itself rewrite public/data.json. It is a health-check / warm-up:
// it fetches the live sources and reports whether they are reachable.
// The real daily refresh is .github/workflows/refresh.yml, which runs
// scripts/fetch-data.js and commits the new public/data.json (Vercel then redeploys).
module.exports = async (req, res) => {
  const checks = {};
  for (const [name, url] of [['yahoo', 'https://query1.finance.yahoo.com/v8/finance/chart/005930.KS?range=1d&interval=1d'], ['yonhap_economy', 'https://www.yna.co.kr/rss/economy.xml'], ['yonhap_world', 'https://www.yna.co.kr/rss/international.xml']]) {
    try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) }); checks[name] = r.ok ? 'ok' : `HTTP ${r.status}`; }
    catch (e) { checks[name] = 'error: ' + String(e).slice(0, 80); }
  }
  res.status(200).json({ ok: true, checkedAt: new Date().toISOString(), checks, note: 'Daily data refresh is done by GitHub Actions (see .github/workflows/refresh.yml).' });
};
