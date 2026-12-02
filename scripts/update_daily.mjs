import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSiteData, getTaipeiIsoNow } from './build_site_data.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const dataDir = path.join(projectRoot, 'data');

const YOUTUBE_PATH = path.join(dataDir, 'youtube_brief.json');
const MARKET_PATH = path.join(dataDir, 'market_brief.json');

const YT_CHANNEL_ID = 'UC0lbAQVpenvfA2QqzsRtL_g';
const UA = 'Mozilla/5.0 (compatible; FinanceDailyBot/1.0)';
const DRY_RUN = process.argv.includes('--dry-run');

const MODEL_FALLBACK_CHAIN = [
  process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
].filter((m, idx, arr) => m && arr.indexOf(m) === idx);

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function getTaipeiContext(now = new Date()) {
  const isoNow = getTaipeiIsoNow(now);
  const iso24hAgo = getTaipeiIsoNow(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const dateStr = isoNow.slice(0, 10);
  const weekdayEn = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    weekday: 'short',
  }).format(now);
  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    nowMs: now.getTime(),
    dateStr,
    weekdayZh: WEEKDAYS_ZH[map[weekdayEn] ?? 0],
    isoNow,
    iso24hAgo,
    timeHm: isoNow.slice(11, 16),
  };
}

function decodeXml(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .trim();
}

function toTaipeiDateStr(dateInput) {
  const d = typeof dateInput === 'number' ? new Date(dateInput) : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return getTaipeiIsoNow(d);
}

function toWeekdayZh(isoDateStr) {
  const d = new Date(`${isoDateStr}T12:00:00+08:00`);
  if (Number.isNaN(d.getTime())) return '';
  const en = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', weekday: 'short' }).format(d);
  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return WEEKDAYS_ZH[map[en] ?? 0];
}

function round2(n) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function round3(n) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

async function fetchJsonSafe(url, label) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    console.warn(`[fetchJsonSafe] ${label} failed: ${err.message}`);
    return null;
  }
}

async function fetchTextSafe(url, label) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    console.warn(`[fetchTextSafe] ${label} failed: ${err.message}`);
    return null;
  }
}

// 1. Official YouTube RSS feed for @yutinghaofinance
async function fetchYoutubeRss(ctx) {
  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${YT_CHANNEL_ID}`;
  const xml = await fetchTextSafe(url, 'YouTube RSS');
  if (!xml) return [];

  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, 5).map((m) => {
    const block = m[1];
    const videoId = decodeXml(block.match(/<yt:videoId>([\s\S]*?)<\/yt:videoId>/)?.[1] || '');
    const title = decodeXml(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
    const publishedRaw = decodeXml(block.match(/<published>([\s\S]*?)<\/published>/)?.[1] || '');
    const desc = decodeXml(block.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] || '');
    const views = block.match(/<media:statistics[^>]*views="(\d+)"/)?.[1] || null;
    const publishedMs = Date.parse(publishedRaw);
    const publishedTaipei = Number.isFinite(publishedMs) ? getTaipeiIsoNow(new Date(publishedMs)) : null;
    const within24h = Number.isFinite(publishedMs) && ctx.nowMs - publishedMs <= 24 * 60 * 60 * 1000;

    // Extract timestamp chapters (e.g., "00:00 市場總覽")
    const chapters = desc
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^\d{1,2}:\d{2}\s+.+/.test(l));

    return {
      videoId,
      title,
      publishedRaw,
      publishedTaipei,
      publishedDate: publishedTaipei ? publishedTaipei.slice(0, 10) : ctx.dateStr,
      within24h,
      views: views ? Number(views) : null,
      youtubeUrl: videoId
        ? `https://www.youtube.com/watch?v=${videoId}`
        : 'https://www.youtube.com/@yutinghaofinance/streams',
      chapters,
      description: desc.slice(0, 1200),
    };
  });

  return entries;
}

// 2. Yahoo Finance chart quote (free public JSON)
async function fetchYahooQuote(symbol, decimals = 2) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
  const j = await fetchJsonSafe(url, `YF:${symbol}`);
  const res = j?.chart?.result?.[0];
  if (!res) return null;

  const meta = res.meta || {};
  const quote = res.indicators?.quote?.[0] || {};
  const rawCloses = quote.close || [];
  const rawHighs = quote.high || [];
  const timestamps = res.timestamp || [];

  const validPairs = [];
  for (let i = 0; i < rawCloses.length; i++) {
    if (typeof rawCloses[i] === 'number' && Number.isFinite(rawCloses[i])) {
      validPairs.push({
        close: rawCloses[i],
        high: typeof rawHighs[i] === 'number' && Number.isFinite(rawHighs[i]) ? rawHighs[i] : null,
        ts: timestamps[i] ? timestamps[i] * 1000 : null,
      });
    }
  }

  const last = typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice : validPairs.at(-1)?.close ?? null;
  const prev = validPairs.length >= 2 ? validPairs.at(-2).close : meta.previousClose ?? null;
  const intradayHigh =
    typeof meta.regularMarketDayHigh === 'number'
      ? meta.regularMarketDayHigh
      : validPairs.at(-1)?.high ?? null;

  const roundFn = decimals === 3 ? round3 : round2;
  const closeVal = roundFn(last);
  const change = last != null && prev != null ? roundFn(last - prev) : null;
  const changePct = change != null && prev ? round2((change / prev) * 100) : null;

  const marketMs = meta.regularMarketTime ? meta.regularMarketTime * 1000 : validPairs.at(-1)?.ts;
  const isUS = !symbol.endsWith('.TW') && symbol !== '^TWII' && symbol !== 'TWD=X';
  const tz = isUS ? 'America/New_York' : 'Asia/Taipei';
  const dataDate = marketMs
    ? new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
        new Date(marketMs)
      )
    : null;

  const marketState = meta.marketState || '';
  const sessionStatus = marketState === 'REGULAR' ? '盤中即時' : '收盤';

  return {
    symbol,
    close: closeVal,
    change,
    changePct,
    intradayHigh: roundFn(intradayHigh),
    dataDate,
    sessionStatus,
    currency: meta.currency || 'USD',
  };
}

// 3. TPEx official OTC index Open API
async function fetchTpexOtc() {
  const arr = await fetchJsonSafe('https://www.tpex.org.tw/openapi/v1/tpex_index', 'TPEx OTC');
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const latest = arr.at(-1);
  const close = parseFloat(latest.Close);
  const change = parseFloat(latest.Change);
  const prev = Number.isFinite(close) && Number.isFinite(change) ? close - change : null;
  const changePct = prev ? round2((change / prev) * 100) : null;
  const rawDate = String(latest.Date || '');
  const dataDate =
    rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : null;

  return {
    close: round2(close),
    change: round2(change),
    changePct,
    intradayHigh: round2(parseFloat(latest.High)),
    dataDate,
    sessionStatus: '收盤',
  };
}

// 4. TWSE official BFI82U Institutional Investors Open API
async function fetchTwseInstitutional() {
  const j = await fetchJsonSafe('https://www.twse.com.tw/rwd/zh/fund/BFI82U?response=json', 'TWSE BFI82U');
  if (!j || j.stat !== 'OK' || !Array.isArray(j.data)) return null;

  const parseYi = (row) => {
    const raw = String(row?.[3] || '0').replace(/,/g, '');
    const n = Number(raw);
    return Number.isFinite(n) ? round2(n / 1e8) : 0;
  };

  let foreign = 0;
  let trust = 0;
  let dealers = 0;
  for (const row of j.data) {
    const name = String(row?.[0] || '');
    if (name.includes('外資')) foreign += parseYi(row);
    else if (name.includes('投信')) trust += parseYi(row);
    else if (name.includes('自營商')) dealers += parseYi(row);
  }
  foreign = round2(foreign);
  trust = round2(trust);
  dealers = round2(dealers);
  const total = round2(foreign + trust + dealers);

  const rawDate = String(j.date || '');
  const dataDate =
    rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : null;

  return {
    dataDate,
    title: j.title || '',
    foreign,
    investment_trust: trust,
    dealers,
    total,
  };
}

// 5. Google News zh-TW RSS (Business + Taiwan/US Stock Queries)
async function fetchFinanceNewsRss() {
  const feeds = [
    'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=zh-TW&gl=TW&ceid=TW:zh-Hant',
    'https://news.google.com/rss/search?q=%E5%8F%B0%E8%82%A1+OR+%E7%BE%8E%E8%82%A1+OR+%E5%8F%B0%E7%A9%8D%E9%9B%BB+OR+%E8%BC%9D%E9%81%94+when:1d&hl=zh-TW&gl=TW&ceid=TW:zh-Hant',
  ];

  const collected = [];
  const seenTitles = new Set();

  for (const url of feeds) {
    const xml = await fetchTextSafe(url, 'GoogleNewsRSS');
    if (!xml) continue;
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const block = m[1];
      const rawTitle = decodeXml(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
      const link = decodeXml(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '');
      const pubDateRaw = decodeXml(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '');
      const source = decodeXml(block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || '財經媒體');
      const cleanTitle = rawTitle.replace(/\s*[-–—]\s*[^-–—]+$/, '').trim();
      if (!cleanTitle || !link || seenTitles.has(cleanTitle)) continue;
      seenTitles.add(cleanTitle);

      const pubIso = toTaipeiDateStr(pubDateRaw);
      collected.push({
        title: cleanTitle,
        source,
        published_at: pubIso ? `${pubIso.slice(0, 10)} ${pubIso.slice(11, 16)}` : '',
        url: link,
      });
      if (collected.length >= 18) break;
    }
  }
  return collected;
}

// Single-request Gemini Free-Tier Synthesis Schema (NO google_search tool needed!)
const SYNTHESIS_SCHEMA = {
  type: 'object',
  required: ['youtube_analysis', 'market_commentary'],
  properties: {
    youtube_analysis: {
      type: 'object',
      required: ['core_thesis', 'analysis_points', 'key_data_and_perspectives', 'investment_watchpoints', 'recent_recaps'],
      properties: {
        core_thesis: { type: 'string' },
        analysis_points: {
          type: 'array',
          items: {
            type: 'object',
            required: ['id', 'category', 'title', 'summary', 'key_metrics', 'sentiment'],
            properties: {
              id: { type: 'integer' },
              category: { type: 'string' },
              title: { type: 'string' },
              summary: { type: 'string' },
              key_metrics: { type: 'array', items: { type: 'string' } },
              sentiment: { type: 'string' },
            },
          },
        },
        key_data_and_perspectives: {
          type: 'array',
          items: {
            type: 'object',
            required: ['label', 'value', 'context'],
            properties: {
              label: { type: 'string' },
              value: { type: 'string' },
              context: { type: 'string' },
            },
          },
        },
        investment_watchpoints: { type: 'array', items: { type: 'string' } },
        recent_recaps: { type: 'array', items: { type: 'string' } },
      },
    },
    market_commentary: {
      type: 'object',
      required: ['market_pulse_summary', 'taiwan_stock_notes', 'us_stock_notes', 'sectors', 'curated_news'],
      properties: {
        market_pulse_summary: { type: 'string' },
        taiwan_stock_notes: { type: 'array', items: { type: 'string' } },
        us_stock_notes: { type: 'array', items: { type: 'string' } },
        sectors: {
          type: 'object',
          required: ['strong', 'weak'],
          properties: {
            strong: {
              type: 'array',
              items: {
                type: 'object',
                required: ['name', 'summary'],
                properties: {
                  name: { type: 'string' },
                  summary: { type: 'string' },
                },
              },
            },
            weak: {
              type: 'array',
              items: {
                type: 'object',
                required: ['name', 'summary'],
                properties: {
                  name: { type: 'string' },
                  summary: { type: 'string' },
                },
              },
            },
          },
        },
        curated_news: {
          type: 'array',
          items: {
            type: 'object',
            required: ['index', 'category', 'sentiment', 'summary'],
            properties: {
              index: { type: 'integer' },
              category: { type: 'string', enum: ['台股', '美股', '總經', '科技AI', '產業'] },
              sentiment: { type: 'string', enum: ['偏多', '偏空', '中性'] },
              summary: { type: 'string' },
            },
          },
        },
      },
    },
  },
};

function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function synthesizeWithGeminiFreeTier(apiKey, rawBundle) {
  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey });

  const prompt = `你是台灣頂尖的繁體中文（zh-TW）財經日報編輯。
以下提供今天（${rawBundle.ctx.dateStr} ${rawBundle.ctx.weekdayZh}）已透過官方 API 與 RSS 抓取的 100% 真實數據，請嚴格根據這些資料撰寫結構化財經分析（絕不捏造任何未出現的數字，也不在文字中出現 "null" 字樣）：

【1. YouTube「游庭皓的財經皓角」官方 RSS 最新影片與章節】
${JSON.stringify(rawBundle.youtubeEntries.slice(0, 3), null, 2)}

【2. 真實台美股與總經匯市行情】
${JSON.stringify(rawBundle.marketSnapshot, null, 2)}

【3. 當日即時繁體中文財經新聞候選清單（index 0..${rawBundle.newsCandidates.length - 1}）】
${JSON.stringify(
  rawBundle.newsCandidates.map((n, i) => ({ index: i, title: n.title, source: n.source, published_at: n.published_at })),
  null,
  2
)}

請輸出嚴格符合 JSON Schema 的物件：
- youtube_analysis：
  - 若第一支影片 within24h=true：緊扣該影片標題與官方章節時間軸（chapters）搭配今日真實行情與新聞，撰寫 core_thesis（2-3 句）、4-5 個 analysis_points（每點含 id 1..5、category、title、summary、2-3 項 key_metrics、sentiment 如「偏多/中性/觀望偏謹慎/中性偏空」）、4 個 key_data_and_perspectives、4 條 investment_watchpoints。
  - 若 within24h=false：core_thesis 簡要說明過去 24 小時無新影片，其餘陣列可留空 []。
  - recent_recaps：針對最近 2 期較早影片（index 1, 2 或 within24h=false 時的 0, 1）各寫 1-2 句脈絡回顧。
- market_commentary：
  - market_pulse_summary：3-4 句精煉的當日台美股與總經盤勢總評（嚴格引用上方真實數字）。
  - taiwan_stock_notes：依序對應台股 6 檔焦點股的 1 句簡短當日表現評析。
  - us_stock_notes：依序對應美股 9 檔焦點股的 1 句簡短當日表現評析。
  - sectors：strong（3 個強勢觀察方向）與 weak（3 個偏弱或震盪族群）摘要，嚴格依今日股價與新聞撰寫。
  - curated_news：從新聞候選清單挑選最具代表性的 8 則財經新聞（回傳其對應的 index、category、sentiment、2-3 句精煉繁體中文 summary）。`;

  for (const model of MODEL_FALLBACK_CHAIN) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`[gemini] Synthesizing with ${model} (Free Tier compatible, attempt ${attempt}/2)...`);
        const interaction = await client.interactions.create({
          model,
          input: prompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: SYNTHESIS_SCHEMA,
          },
          store: false,
        });
        const parsed = parseJsonResponse(interaction.output_text);
        console.log(`[gemini] Synthesis succeeded with ${model}!`);
        return { data: parsed, modelUsed: model };
      } catch (err) {
        const msg = err?.message || String(err);
        console.warn(`[gemini] ${model} attempt ${attempt} failed: ${msg}`);
        const isQuotaOrRate = /429|quota|rate|Too Many Requests/i.test(msg);
        if (isQuotaOrRate && attempt === 1) {
          console.log('[gemini] Waiting 15s before retry/fallback...');
          await new Promise((r) => setTimeout(r, 15000));
        } else {
          break;
        }
      }
    }
  }
  return null;
}

function buildFallbackSynthesis(rawBundle) {
  const latest = rawBundle.youtubeEntries[0];
  const hasNew = Boolean(latest?.within24h);
  const chapters = latest?.chapters || [];
  const twIdx = rawBundle.marketSnapshot.taiwan.taiex;
  const usSox = rawBundle.marketSnapshot.us.sox;

  const analysisPoints = hasNew
    ? (chapters.length >= 3 ? chapters.slice(0, 5) : ['00:00 本集財經重點整理']).map((ch, idx) => ({
        id: idx + 1,
        category: '節目章節重點',
        title: ch,
        summary: `本集《早晨財經速解讀》於章節「${ch}」切入剖析當日台美股、總經數據與市場資金焦點，建議搭配原片時間軸完整收看。`,
        key_metrics: [
          twIdx?.close ? `台股加權 ${twIdx.close.toLocaleString('en-US')}（${twIdx.changePct >= 0 ? '+' : ''}${twIdx.changePct}%）` : '台股最新盤勢',
          usSox?.close ? `費半 ${usSox.close.toLocaleString('en-US')}（${usSox.changePct >= 0 ? '+' : ''}${usSox.changePct}%）` : '美股科技動向',
        ],
        sentiment: '中性',
      }))
    : [];

  return {
    youtube_analysis: {
      core_thesis: hasNew
        ? `本集《早晨財經速解讀》於 ${latest.publishedDate} 上架，主題鎖定「${latest.title}」，涵蓋 ${chapters.slice(0, 4).join('、') || '台美股與總經重點'}。`
        : `過去 24 小時內 YouTube 頻道「游庭皓的財經皓角」無新影片更新，以下保留最近期節目供脈絡回顧。`,
      analysis_points: analysisPoints,
      key_data_and_perspectives: [
        {
          label: '台灣加權指數',
          value: twIdx?.close ? `${twIdx.close.toLocaleString('en-US')}（${twIdx.changePct >= 0 ? '+' : ''}${twIdx.changePct}%）` : '—',
          context: '最新交易日大盤表現。',
        },
        {
          label: '費城半導體指數',
          value: usSox?.close ? `${usSox.close.toLocaleString('en-US')}（${usSox.changePct >= 0 ? '+' : ''}${usSox.changePct}%）` : '—',
          context: '牽動台股科技權值股情緒的核心指標。',
        },
      ],
      investment_watchpoints: [
        '追蹤美股半導體指數與台積電 ADR 走勢，觀察外資與投信在台股的籌碼延續性。',
        '留意美元指數與美國 10 年期公債殖利率變化對高估值科技股與匯市的影響。',
      ],
      recent_recaps: [
        '前一期《早晨財經速解讀》晨間直播存檔，提供近期台美股與總經脈絡銜接。',
        '較早期《早晨財經速解讀》直播存檔，供趨勢對照參考。',
      ],
    },
    market_commentary: {
      market_pulse_summary: `截至 ${rawBundle.ctx.dateStr}（${rawBundle.ctx.weekdayZh}），台灣加權指數報 ${twIdx?.close ?? '—'} 點（${twIdx?.changePct != null ? `${twIdx.changePct >= 0 ? '+' : ''}${twIdx.changePct}%` : '—'}），美股費城半導體指數報 ${usSox?.close ?? '—'} 點（${usSox?.changePct != null ? `${usSox.changePct >= 0 ? '+' : ''}${usSox.changePct}%` : '—'}）。本頁數據由交易所公開 API 與財經新聞 RSS 自動即時彙整。`,
      taiwan_stock_notes: rawBundle.marketSnapshot.taiwan.stocks.map((s) => `${s.name}最新報價 ${s.close ?? '—'} 元。`),
      us_stock_notes: rawBundle.marketSnapshot.us.stocks.map((s) => `${s.name}最新報價 ${s.close ?? '—'} 美元。`),
      sectors: {
        strong: [{ name: '權值與強勢電子', summary: '請對照今日權值股與焦點新聞觀察盤面領漲族群。' }],
        weak: [{ name: '震盪整理族群', summary: '請留意高檔獲利了結與法人調節動向。' }],
      },
      curated_news: rawBundle.newsCandidates.slice(0, 8).map((n, idx) => ({
        index: idx,
        category: /美股|道瓊|那斯達克|費半|輝達|蘋果|巴菲特/.test(n.title)
          ? '美股'
          : /AI|晶片|半導體|機器人/.test(n.title)
            ? '科技AI'
            : /匯率|台幣|聯準會|Fed|通膨|油價|黃金|美債|PMI|減稅/.test(n.title)
              ? '總經'
              : '台股',
        sentiment: '中性',
        summary: `${n.title}（來源：${n.source}，發布時間：${n.published_at || rawBundle.ctx.dateStr}）。點擊下方連結查看完整原文報導。`,
      })),
    },
  };
}

function assembleFinalFiles(ctx, rawBundle, synth, modelUsed) {
  const entries = rawBundle.youtubeEntries;
  const latest = entries[0] || null;
  const hasNew = Boolean(latest?.within24h);
  const ytSynth = synth.youtube_analysis;
  const mkSynth = synth.market_commentary;

  const recentPool = hasNew ? entries.slice(1, 3) : entries.slice(0, 2);
  const youtubeBrief = {
    channel: {
      name: '游庭皓的財經皓角',
      handle: '@yutinghaofinance',
      host: '游庭皓',
      program: '早晨財經速解讀',
      schedule: '每週一至週五 08:30–09:00（台股開盤前 30 分鐘固定直播）',
      channel_url: 'https://www.youtube.com/@yutinghaofinance',
      streams_url: 'https://www.youtube.com/@yutinghaofinance/streams',
      videos_url: 'https://www.youtube.com/@yutinghaofinance/videos',
      apple_podcasts_url: 'https://podcasts.apple.com/tw/podcast/id1473187214',
    },
    check_metadata: {
      reference_date: ctx.dateStr,
      reference_weekday: ctx.weekdayZh,
      checked_at: ctx.isoNow,
      window_start: ctx.iso24hAgo,
      window_end: ctx.isoNow,
      date_verification_note: `由 GitHub Actions 於 ${ctx.isoNow} 自動連線 YouTube 官方 Atom RSS（頻道 ID：${YT_CHANNEL_ID}）精確核對影片發布時間戳記。`,
      tabs_checked: [
        'YouTube 官方頻道 Atom RSS Feed (UC0lbAQVpenvfA2QqzsRtL_g)',
        'YouTube 直播與影片最新上架時間戳記',
      ],
    },
    has_new_video_last_24h: hasNew,
    status_summary: hasNew
      ? `過去 24 小時內確認有 1 支最新影片／直播更新（發布時間：${latest.publishedTaipei?.slice(0, 16).replace('T', ' ')} 台北時間）。`
      : `過去 24 小時內（${ctx.iso24hAgo.slice(5, 16).replace('T', ' ')} ～ ${ctx.isoNow.slice(5, 16).replace('T', ' ')}）YouTube 頻道「游庭皓的財經皓角」無新影片更新（可能為週末休播或尚未開播）。`,
    latest_video: hasNew
      ? {
          title: latest.title,
          short_title: latest.title.replace(/^\d{4}\/\d{1,2}\/\d{1,2}\([^)]+\)/, '').replace(/【[^】]+】$/, '').trim() || latest.title,
          type: '直播',
          type_en: 'live_stream',
          published_date: latest.publishedDate,
          published_time_cst: latest.publishedTaipei || ctx.isoNow,
          published_display: `${latest.publishedDate.replace(/-/g, '/')}（${toWeekdayZh(latest.publishedDate).replace('星期', '')}）${latest.publishedTaipei?.slice(11, 16) || '08:30'} 上架`,
          duration: latest.chapters.length > 0 ? `含 ${latest.chapters.length} 個官方章節` : '約 30 分鐘',
          views_approx: latest.views ? `約 ${(latest.views / 10000).toFixed(1)} 萬次（${latest.views.toLocaleString('en-US')} 次）` : null,
          youtube_url: latest.youtubeUrl,
          youtube_search_url: `https://www.youtube.com/results?search_query=${encodeURIComponent(latest.title)}`,
          podcast_url: 'https://podcasts.apple.com/tw/podcast/id1473187214',
          url_note: '直連 YouTube 官方 RSS 回傳之驗證單片網址。',
          core_thesis: ytSynth.core_thesis,
          analysis_points: ytSynth.analysis_points,
          key_data_and_perspectives: ytSynth.key_data_and_perspectives,
          investment_watchpoints: ytSynth.investment_watchpoints,
          source_transparency: {
            has_full_transcript: false,
            scope_label: `YouTube 官方 RSS 標題與章節時間軸＋當日即時市場數據（${modelUsed ? `由 ${modelUsed} 彙整` : '結構化直出'}，無完整逐字稿）`,
            explanation:
              '本摘要係直接抓取 YouTube 官方頻道 RSS 回傳之單片標題、發布時間戳記與主持人設定之官方章節時間軸，結合當日交易所行情與財經新聞整理而成，未取得完整逐字稿，絕不捏造主持人未查證之逐字原話。',
            sources_referenced: [
              `YouTube 官方頻道 RSS（Video ID: ${latest.videoId}）`,
              '台灣證券交易所 TWSE / 櫃買中心 TPEx 公開資料',
              'Yahoo Finance 國際指數與個股報價、Google News 繁體中文財經新聞',
            ],
          },
        }
      : null,
    recent_episodes_reference: recentPool.map((ep, idx) => ({
      date: ep.publishedDate,
      weekday: toWeekdayZh(ep.publishedDate),
      within_24h: false,
      title: ep.title,
      type: '直播',
      views_approx: ep.views ? `約 ${(ep.views / 10000).toFixed(1)} 萬次` : null,
      youtube_url: ep.youtubeUrl,
      brief_recap: ytSynth.recent_recaps?.[idx] || `官方章節重點：${ep.chapters.slice(0, 4).join('、') || ep.title}（非過去 24 小時更新，供脈絡參考）。`,
    })),
  };

  const snap = rawBundle.marketSnapshot;
  const twDate = snap.taiwan.taiex?.dataDate || ctx.dateStr;
  const usDate = snap.us.spx?.dataDate || ctx.dateStr;

  const curatedNews = (mkSynth.curated_news || [])
    .map((c, idx) => {
      const orig = rawBundle.newsCandidates[c.index];
      if (!orig) return null;
      return {
        id: `news-${idx + 1}`,
        title: orig.title,
        category: c.category,
        sentiment: c.sentiment,
        summary: c.summary,
        source: orig.source,
        published_at: orig.published_at || `${ctx.dateStr} ${ctx.timeHm}`,
        url: orig.url,
      };
    })
    .filter(Boolean);

  const marketBrief = {
    meta: {
      as_of_date: ctx.dateStr,
      as_of_weekday: ctx.weekdayZh,
      generated_at: ctx.isoNow,
      timezone: 'Asia/Taipei (UTC+8)',
      date_verification_note: `本資料由雲端排程於 ${ctx.isoNow} 自動向台灣證交所 TWSE、櫃買中心 TPEx、Yahoo Finance 與 Google News 財經 RSS 即時抓取。台股基準日 ${twDate}；美股基準日 ${usDate}。`,
      disclaimer: '本資料自動整理自公開交易所與財經媒體資訊，僅供市場動態參考，不構成任何投資建議。',
    },
    market_pulse_summary: mkSynth.market_pulse_summary,
    taiwan_market: {
      data_date: twDate,
      session_status: snap.taiwan.taiex?.sessionStatus || '收盤',
      indices: [
        {
          symbol: 'TAIEX',
          name: '台灣加權指數',
          close: snap.taiwan.taiex?.close ?? null,
          change: snap.taiwan.taiex?.change ?? null,
          change_pct: snap.taiwan.taiex?.changePct ?? null,
          turnover_twd_billion: null,
          turnover_display: null,
          intraday_high: snap.taiwan.taiex?.intradayHigh ?? null,
          data_date: twDate,
          session_status: snap.taiwan.taiex?.sessionStatus || '收盤',
          note: snap.taiwan.taiex?.intradayHigh ? `盤中最高觸及 ${snap.taiwan.taiex.intradayHigh.toLocaleString('en-US')} 點` : '集中市場加權股價指數',
        },
        {
          symbol: 'OTC',
          name: '櫃買指數 (TPEx)',
          close: snap.taiwan.otc?.close ?? null,
          change: snap.taiwan.otc?.change ?? null,
          change_pct: snap.taiwan.otc?.changePct ?? null,
          turnover_twd_billion: null,
          turnover_display: null,
          intraday_high: snap.taiwan.otc?.intradayHigh ?? null,
          data_date: snap.taiwan.otc?.dataDate || twDate,
          session_status: snap.taiwan.otc?.sessionStatus || '收盤',
          note: '櫃檯買賣中心官方股價指數（中小型股指標）',
        },
      ],
      institutional_investors: {
        data_date: snap.taiwan.inst?.dataDate || twDate,
        market: '上市集中市場',
        unit: '億元 (新台幣)',
        foreign: snap.taiwan.inst?.foreign ?? null,
        investment_trust: snap.taiwan.inst?.investment_trust ?? null,
        dealers: snap.taiwan.inst?.dealers ?? null,
        total: snap.taiwan.inst?.total ?? null,
        note: snap.taiwan.inst
          ? `證交所官方統計：三大法人合計${snap.taiwan.inst.total >= 0 ? '買超' : '賣超'} ${Math.abs(snap.taiwan.inst.total)} 億元`
          : '當日證交所三大法人統計尚未公告',
      },
      key_stocks: snap.taiwan.stocks.map((s, i) => ({
        ticker: s.ticker,
        name: s.name,
        close: s.close,
        change: s.change,
        change_pct: s.changePct,
        currency: 'TWD',
        data_date: s.dataDate || twDate,
        session_status: s.sessionStatus || '收盤',
        note: mkSynth.taiwan_stock_notes?.[i] || `${s.name}最新市場報價`,
      })),
      sectors: mkSynth.sectors,
    },
    us_market: {
      data_date: usDate,
      session_status: snap.us.spx?.sessionStatus || '收盤',
      note: `美股四大指數與科技權值股最新報價（資料基準日 ${usDate}，${snap.us.spx?.sessionStatus || '收盤'}）。`,
      indices: [
        { symbol: 'DJI', name: '道瓊工業指數', ...snap.us.dji },
        { symbol: 'SPX', name: '標普 500 指數 (S&P 500)', ...snap.us.spx },
        { symbol: 'IXIC', name: '那斯達克綜合指數 (NASDAQ)', ...snap.us.ixic },
        { symbol: 'SOX', name: '費城半導體指數', ...snap.us.sox },
      ].map((idx) => ({
        symbol: idx.symbol,
        name: idx.name,
        close: idx.close ?? null,
        change: idx.change ?? null,
        change_pct: idx.changePct ?? null,
        data_date: idx.dataDate || usDate,
        session_status: idx.sessionStatus || '收盤',
      })),
      key_stocks: snap.us.stocks.map((s, i) => ({
        ticker: s.ticker,
        name: s.name,
        close: s.close,
        change: s.change,
        change_pct: s.changePct,
        currency: 'USD',
        data_date: s.dataDate || usDate,
        session_status: s.sessionStatus || '收盤',
        note: mkSynth.us_stock_notes?.[i] || `${s.name}最新美股報價`,
      })),
    },
    macro_fx_commodities: snap.macro.map((m) => ({
      id: m.id,
      name: m.name,
      value: m.close,
      unit: m.unit,
      display_value: m.displayValue,
      change: m.change,
      change_display: m.changeDisplay,
      change_pct: m.changePct,
      data_date: m.dataDate || ctx.dateStr,
      session_status: m.sessionStatus || '參考價',
      note: m.note,
    })),
    news: curatedNews,
  };

  return { youtubeBrief, marketBrief };
}

async function main() {
  const ctx = getTaipeiContext();
  console.log(`=== Finance Daily Cloud Updater | ${ctx.dateStr} (${ctx.weekdayZh}) ${ctx.timeHm} Asia/Taipei ===`);

  if (DRY_RUN) {
    const yt = JSON.parse(fs.readFileSync(YOUTUBE_PATH, 'utf8'));
    const mk = JSON.parse(fs.readFileSync(MARKET_PATH, 'utf8'));
    if (!yt?.channel?.streams_url || !mk?.meta?.as_of_date) {
      throw new Error('Existing JSON files missing required metadata');
    }
    console.log(`[dry-run] Existing files OK | yt=${yt.check_metadata?.reference_date} | mk=${mk.meta.as_of_date} | models=${MODEL_FALLBACK_CHAIN.join(' -> ')}`);
    return;
  }

  console.log('[step 1] Fetching free live feeds (YouTube RSS, TWSE, TPEx, Yahoo Finance, Google News RSS)...');
  const twStockDefs = [
    { ticker: '2330', sym: '2330.TW', name: '台積電' },
    { ticker: '2454', sym: '2454.TW', name: '聯發科' },
    { ticker: '2317', sym: '2317.TW', name: '鴻海' },
    { ticker: '2308', sym: '2308.TW', name: '台達電' },
    { ticker: '2382', sym: '2382.TW', name: '廣達' },
    { ticker: '3037', sym: '3037.TW', name: '欣興' },
  ];
  const usStockDefs = [
    { ticker: 'TSM', name: '台積電 ADR' },
    { ticker: 'NVDA', name: '輝達 (NVIDIA)' },
    { ticker: 'AMD', name: '超微 (AMD)' },
    { ticker: 'AVGO', name: '博通 (Broadcom)' },
    { ticker: 'META', name: 'Meta Platforms' },
    { ticker: 'GOOGL', name: 'Alphabet (Google)' },
    { ticker: 'AMZN', name: '亞馬遜 (Amazon)' },
    { ticker: 'AAPL', name: '蘋果 (Apple)' },
    { ticker: 'MSFT', name: '微軟 (Microsoft)' },
  ];

  const [
    youtubeEntries,
    taiex,
    otc,
    inst,
    twStocksRaw,
    dji,
    spx,
    ixic,
    sox,
    usStocksRaw,
    usdTwd,
    dxy,
    us10y,
    gold,
    wti,
    brent,
    btc,
    newsCandidates,
  ] = await Promise.all([
    fetchYoutubeRss(ctx),
    fetchYahooQuote('^TWII'),
    fetchTpexOtc(),
    fetchTwseInstitutional(),
    Promise.all(twStockDefs.map(async (d) => ({ ...d, ...(await fetchYahooQuote(d.sym)) }))),
    fetchYahooQuote('^DJI'),
    fetchYahooQuote('^GSPC'),
    fetchYahooQuote('^IXIC'),
    fetchYahooQuote('^SOX'),
    Promise.all(usStockDefs.map(async (d) => ({ ...d, ...(await fetchYahooQuote(d.ticker)) }))),
    fetchYahooQuote('TWD=X', 3),
    fetchYahooQuote('DX-Y.NYB'),
    fetchYahooQuote('^TNX', 3),
    fetchYahooQuote('GC=F'),
    fetchYahooQuote('CL=F'),
    fetchYahooQuote('BZ=F'),
    fetchYahooQuote('BTC-USD'),
    fetchFinanceNewsRss(),
  ]);

  const fmtPct = (p) => (p != null ? `${p >= 0 ? '+' : ''}${p}%` : '—');
  const macro = [
    {
      id: 'usd_twd',
      name: '美元兌新台幣 (USD/TWD)',
      unit: 'TWD',
      close: usdTwd?.close ?? null,
      displayValue: usdTwd?.close != null ? `${usdTwd.close.toFixed(3)} 元` : '—',
      change: usdTwd?.change ?? null,
      changeDisplay: fmtPct(usdTwd?.changePct),
      changePct: usdTwd?.changePct ?? null,
      dataDate: usdTwd?.dataDate || ctx.dateStr,
      sessionStatus: usdTwd?.sessionStatus || '參考價',
      note: '國際外匯市場即時／最新美元兌新台幣匯率參考',
    },
    {
      id: 'dxy',
      name: '美元指數 (DXY)',
      unit: 'pts',
      close: dxy?.close ?? null,
      displayValue: dxy?.close != null ? dxy.close.toFixed(2) : '—',
      change: dxy?.change ?? null,
      changeDisplay: fmtPct(dxy?.changePct),
      changePct: dxy?.changePct ?? null,
      dataDate: dxy?.dataDate || ctx.dateStr,
      sessionStatus: dxy?.sessionStatus || '收盤',
      note: '衡量美元對一籃子主要貨幣強弱之核心指標',
    },
    {
      id: 'us10y',
      name: '美國 10 年期公債殖利率 (US10Y)',
      unit: '%',
      close: us10y?.close ?? null,
      displayValue: us10y?.close != null ? `${us10y.close.toFixed(3)}%` : '—',
      change: us10y?.change ?? null,
      changeDisplay: us10y?.change != null ? `${us10y.change >= 0 ? '+' : ''}${(us10y.change * 100).toFixed(1)} 基點` : '—',
      changePct: us10y?.changePct ?? null,
      dataDate: us10y?.dataDate || ctx.dateStr,
      sessionStatus: us10y?.sessionStatus || '收盤',
      note: '全球資產定價之錨，直接牽動科技股本益比評價',
    },
    {
      id: 'gold',
      name: '黃金期貨 (GC=F)',
      unit: 'USD/oz',
      close: gold?.close ?? null,
      displayValue: gold?.close != null ? `$${gold.close.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / 盎司` : '—',
      change: gold?.change ?? null,
      changeDisplay: fmtPct(gold?.changePct),
      changePct: gold?.changePct ?? null,
      dataDate: gold?.dataDate || ctx.dateStr,
      sessionStatus: gold?.sessionStatus || '收盤',
      note: 'COMEX 黃金主力期貨報價，反映避險情緒與實質利率預期',
    },
    {
      id: 'wti_oil',
      name: 'WTI 西德州原油期貨',
      unit: 'USD/bbl',
      close: wti?.close ?? null,
      displayValue: wti?.close != null ? `$${wti.close.toFixed(2)} / 桶` : '—',
      change: wti?.change ?? null,
      changeDisplay: fmtPct(wti?.changePct),
      changePct: wti?.changePct ?? null,
      dataDate: wti?.dataDate || ctx.dateStr,
      sessionStatus: wti?.sessionStatus || '收盤',
      note: '北美基準原油期貨報價',
    },
    {
      id: 'brent_oil',
      name: '布蘭特原油期貨 (Brent)',
      unit: 'USD/bbl',
      close: brent?.close ?? null,
      displayValue: brent?.close != null ? `$${brent.close.toFixed(2)} / 桶` : '—',
      change: brent?.change ?? null,
      changeDisplay: fmtPct(brent?.changePct),
      changePct: brent?.changePct ?? null,
      dataDate: brent?.dataDate || ctx.dateStr,
      sessionStatus: brent?.sessionStatus || '收盤',
      note: '國際油價基準，牽動全球能源與通膨預期',
    },
    {
      id: 'btc',
      name: '比特幣 (BTC/USD)',
      unit: 'USD',
      close: btc?.close ?? null,
      displayValue: btc?.close != null ? `$${btc.close.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : '—',
      change: btc?.change ?? null,
      changeDisplay: fmtPct(btc?.changePct),
      changePct: btc?.changePct ?? null,
      dataDate: btc?.dataDate || ctx.dateStr,
      sessionStatus: '24H 即時',
      note: '全球風險資產流動性風向球',
    },
  ];

  const rawBundle = {
    ctx,
    youtubeEntries,
    marketSnapshot: {
      taiwan: { taiex, otc, inst, stocks: twStocksRaw },
      us: { dji, spx, ixic, sox, stocks: usStocksRaw },
      macro,
    },
    newsCandidates,
  };

  console.log(
    `[step 1 done] YT=${youtubeEntries.length} (new24h=${youtubeEntries[0]?.within24h ?? false}), TAIEX=${taiex?.close}, SOX=${sox?.close}, News=${newsCandidates.length}`
  );

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  let synthResult = null;
  if (apiKey) {
    synthResult = await synthesizeWithGeminiFreeTier(apiKey, rawBundle);
  } else {
    console.warn('[gemini] GEMINI_API_KEY not provided; using deterministic fallback synthesis.');
  }

  const synth = synthResult?.data || buildFallbackSynthesis(rawBundle);
  const modelUsed = synthResult?.modelUsed || null;

  const { youtubeBrief, marketBrief } = assembleFinalFiles(ctx, rawBundle, synth, modelUsed);

  fs.writeFileSync(YOUTUBE_PATH, JSON.stringify(youtubeBrief, null, 2) + '\n', 'utf8');
  fs.writeFileSync(MARKET_PATH, JSON.stringify(marketBrief, null, 2) + '\n', 'utf8');
  buildSiteData();

  console.log(
    `[done] Updated for ${ctx.dateStr} | yt_new_24h=${youtubeBrief.has_new_video_last_24h} | news=${marketBrief.news.length} | ai_model=${modelUsed || 'fallback'}`
  );
}

main().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
