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

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
const DRY_RUN = process.argv.includes('--dry-run');

const WEEKDAYS_ZH = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function getTaipeiContext(now = new Date()) {
  const isoNow = getTaipeiIsoNow(now);
  const iso24hAgo = getTaipeiIsoNow(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const dateStr = isoNow.slice(0, 10);

  const weekdayEn = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    weekday: 'short',
  }).format(now);
  const weekdayIndexMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekdayZh = WEEKDAYS_ZH[weekdayIndexMap[weekdayEn] ?? 0];

  return {
    dateStr,
    weekdayZh,
    isoNow,
    iso24hAgo,
    timeHm: isoNow.slice(11, 16),
  };
}

const YOUTUBE_SCHEMA = {
  type: 'object',
  required: [
    'channel',
    'check_metadata',
    'has_new_video_last_24h',
    'status_summary',
    'latest_video',
    'recent_episodes_reference',
  ],
  properties: {
    channel: {
      type: 'object',
      required: [
        'name',
        'handle',
        'host',
        'program',
        'schedule',
        'channel_url',
        'streams_url',
        'videos_url',
        'apple_podcasts_url',
      ],
      properties: {
        name: { type: 'string' },
        handle: { type: 'string' },
        host: { type: 'string' },
        program: { type: 'string' },
        schedule: { type: 'string' },
        channel_url: { type: 'string' },
        streams_url: { type: 'string' },
        videos_url: { type: 'string' },
        apple_podcasts_url: { type: 'string' },
      },
    },
    check_metadata: {
      type: 'object',
      required: [
        'reference_date',
        'reference_weekday',
        'checked_at',
        'window_start',
        'window_end',
        'date_verification_note',
        'tabs_checked',
      ],
      properties: {
        reference_date: { type: 'string' },
        reference_weekday: { type: 'string' },
        checked_at: { type: 'string' },
        window_start: { type: 'string' },
        window_end: { type: 'string' },
        date_verification_note: { type: 'string' },
        tabs_checked: { type: 'array', items: { type: 'string' } },
      },
    },
    has_new_video_last_24h: { type: 'boolean' },
    status_summary: { type: 'string' },
    latest_video: {
      type: ['object', 'null'],
      properties: {
        title: { type: 'string' },
        short_title: { type: 'string' },
        type: { type: 'string' },
        type_en: { type: 'string' },
        published_date: { type: 'string' },
        published_time_cst: { type: 'string' },
        published_display: { type: 'string' },
        duration: { type: ['string', 'null'] },
        views_approx: { type: ['string', 'null'] },
        youtube_url: { type: 'string' },
        youtube_search_url: { type: 'string' },
        podcast_url: { type: 'string' },
        url_note: { type: 'string' },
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
        source_transparency: {
          type: 'object',
          required: ['has_full_transcript', 'scope_label', 'explanation', 'sources_referenced'],
          properties: {
            has_full_transcript: { type: 'boolean' },
            scope_label: { type: 'string' },
            explanation: { type: 'string' },
            sources_referenced: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
    recent_episodes_reference: {
      type: 'array',
      items: {
        type: 'object',
        required: ['date', 'weekday', 'within_24h', 'title', 'type', 'views_approx', 'youtube_url', 'brief_recap'],
        properties: {
          date: { type: 'string' },
          weekday: { type: 'string' },
          within_24h: { type: 'boolean' },
          title: { type: 'string' },
          type: { type: 'string' },
          views_approx: { type: ['string', 'null'] },
          youtube_url: { type: 'string' },
          brief_recap: { type: 'string' },
        },
      },
    },
  },
};

const MARKET_SCHEMA = {
  type: 'object',
  required: [
    'meta',
    'market_pulse_summary',
    'taiwan_market',
    'us_market',
    'macro_fx_commodities',
    'news',
  ],
  properties: {
    meta: {
      type: 'object',
      required: [
        'as_of_date',
        'as_of_weekday',
        'generated_at',
        'timezone',
        'date_verification_note',
        'disclaimer',
      ],
      properties: {
        as_of_date: { type: 'string' },
        as_of_weekday: { type: 'string' },
        generated_at: { type: 'string' },
        timezone: { type: 'string' },
        date_verification_note: { type: 'string' },
        disclaimer: { type: 'string' },
      },
    },
    market_pulse_summary: { type: 'string' },
    taiwan_market: {
      type: 'object',
      required: ['data_date', 'session_status', 'indices', 'institutional_investors', 'key_stocks', 'sectors'],
      properties: {
        data_date: { type: 'string' },
        session_status: { type: 'string' },
        indices: {
          type: 'array',
          items: {
            type: 'object',
            required: [
              'symbol',
              'name',
              'close',
              'change',
              'change_pct',
              'turnover_twd_billion',
              'turnover_display',
              'intraday_high',
              'data_date',
              'session_status',
              'note',
            ],
            properties: {
              symbol: { type: 'string' },
              name: { type: 'string' },
              close: { type: ['number', 'null'] },
              change: { type: ['number', 'null'] },
              change_pct: { type: ['number', 'null'] },
              turnover_twd_billion: { type: ['number', 'null'] },
              turnover_display: { type: ['string', 'null'] },
              intraday_high: { type: ['number', 'null'] },
              data_date: { type: 'string' },
              session_status: { type: 'string' },
              note: { type: 'string' },
            },
          },
        },
        institutional_investors: {
          type: 'object',
          required: ['data_date', 'market', 'unit', 'foreign', 'investment_trust', 'dealers', 'total', 'note'],
          properties: {
            data_date: { type: 'string' },
            market: { type: 'string' },
            unit: { type: 'string' },
            foreign: { type: ['number', 'null'] },
            investment_trust: { type: ['number', 'null'] },
            dealers: { type: ['number', 'null'] },
            total: { type: ['number', 'null'] },
            note: { type: 'string' },
          },
        },
        key_stocks: {
          type: 'array',
          items: {
            type: 'object',
            required: ['ticker', 'name', 'close', 'change', 'change_pct', 'currency', 'data_date', 'session_status', 'note'],
            properties: {
              ticker: { type: 'string' },
              name: { type: 'string' },
              close: { type: ['number', 'null'] },
              change: { type: ['number', 'null'] },
              change_pct: { type: ['number', 'null'] },
              currency: { type: 'string' },
              data_date: { type: 'string' },
              session_status: { type: 'string' },
              note: { type: 'string' },
            },
          },
        },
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
      },
    },
    us_market: {
      type: 'object',
      required: ['data_date', 'session_status', 'note', 'indices', 'key_stocks'],
      properties: {
        data_date: { type: 'string' },
        session_status: { type: 'string' },
        note: { type: 'string' },
        indices: {
          type: 'array',
          items: {
            type: 'object',
            required: ['symbol', 'name', 'close', 'change', 'change_pct', 'data_date', 'session_status'],
            properties: {
              symbol: { type: 'string' },
              name: { type: 'string' },
              close: { type: ['number', 'null'] },
              change: { type: ['number', 'null'] },
              change_pct: { type: ['number', 'null'] },
              data_date: { type: 'string' },
              session_status: { type: 'string' },
            },
          },
        },
        key_stocks: {
          type: 'array',
          items: {
            type: 'object',
            required: ['ticker', 'name', 'close', 'change', 'change_pct', 'currency', 'data_date', 'session_status', 'note'],
            properties: {
              ticker: { type: 'string' },
              name: { type: 'string' },
              close: { type: ['number', 'null'] },
              change: { type: ['number', 'null'] },
              change_pct: { type: ['number', 'null'] },
              currency: { type: 'string' },
              data_date: { type: 'string' },
              session_status: { type: 'string' },
              note: { type: 'string' },
            },
          },
        },
      },
    },
    macro_fx_commodities: {
      type: 'array',
      items: {
        type: 'object',
        required: [
          'id',
          'name',
          'value',
          'unit',
          'display_value',
          'change',
          'change_display',
          'change_pct',
          'data_date',
          'session_status',
          'note',
        ],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          value: { type: ['number', 'null'] },
          unit: { type: 'string' },
          display_value: { type: 'string' },
          change: { type: ['number', 'null'] },
          change_display: { type: 'string' },
          change_pct: { type: ['number', 'null'] },
          data_date: { type: 'string' },
          session_status: { type: 'string' },
          note: { type: 'string' },
        },
      },
    },
    news: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'category', 'sentiment', 'summary', 'source', 'published_at', 'url'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          category: { type: 'string', enum: ['台股', '美股', '總經', '科技AI', '產業'] },
          sentiment: { type: 'string', enum: ['偏多', '偏空', '中性'] },
          summary: { type: 'string' },
          source: { type: 'string' },
          published_at: { type: 'string' },
          url: { type: 'string' },
        },
      },
    },
  },
};

function parseJsonResponse(rawText, label) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error(`[${label}] Empty response from Gemini Interactions API.`);
  }
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`[${label}] Failed to parse JSON: ${err.message}\nRaw snippet: ${cleaned.slice(0, 400)}`);
  }
}

function extractCitationUrls(interaction) {
  const urls = [];
  const seen = new Set();
  for (const step of interaction?.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const part of step.content ?? []) {
      for (const ann of part.annotations ?? []) {
        if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
          seen.add(ann.url);
          urls.push({ url: ann.url, title: ann.title || '' });
        }
      }
    }
  }
  return urls;
}

function sanitizeNoNullLiteral(obj) {
  if (typeof obj === 'string') {
    return obj.replace(/，故填\s*null/gi, '').replace(/填\s*null/gi, '暫未揭露');
  }
  if (Array.isArray(obj)) return obj.map(sanitizeNoNullLiteral);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = sanitizeNoNullLiteral(v);
    }
    return out;
  }
  return obj;
}

function validateYoutubeBrief(data) {
  if (!data || typeof data !== 'object') throw new Error('youtube_brief is not an object');
  if (typeof data.has_new_video_last_24h !== 'boolean') {
    throw new Error('youtube_brief.has_new_video_last_24h must be boolean');
  }
  if (!data.channel?.streams_url || !data.check_metadata?.reference_date) {
    throw new Error('youtube_brief missing channel or check_metadata');
  }
  if (data.has_new_video_last_24h) {
    if (!data.latest_video?.title || !Array.isArray(data.latest_video?.analysis_points)) {
      throw new Error('youtube_brief.latest_video incomplete when has_new_video_last_24h=true');
    }
  }
  if (!Array.isArray(data.recent_episodes_reference)) {
    throw new Error('youtube_brief.recent_episodes_reference must be an array');
  }
}

function validateMarketBrief(data) {
  if (!data || typeof data !== 'object') throw new Error('market_brief is not an object');
  if (!data.meta?.as_of_date || !data.market_pulse_summary) {
    throw new Error('market_brief missing meta or market_pulse_summary');
  }
  if (!Array.isArray(data.taiwan_market?.indices) || data.taiwan_market.indices.length === 0) {
    throw new Error('market_brief.taiwan_market.indices must be non-empty');
  }
  if (!Array.isArray(data.us_market?.indices) || data.us_market.indices.length === 0) {
    throw new Error('market_brief.us_market.indices must be non-empty');
  }
  if (!Array.isArray(data.news) || data.news.length < 4) {
    throw new Error(`market_brief.news too short (${data.news?.length ?? 0})`);
  }
  for (const item of data.news) {
    if (!item.url || !/^https?:\/\//i.test(item.url)) {
      item.url = 'https://news.cnyes.com/';
    }
  }
}

async function runGroundedJsonInteraction(client, { label, prompt, schema, maxAttempts = 3 }) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      console.log(`[${label}] Calling Gemini Interactions API (${DEFAULT_MODEL}) attempt ${attempt}/${maxAttempts}...`);
      const interaction = await client.interactions.create({
        model: DEFAULT_MODEL,
        input: prompt,
        tools: [{ type: 'google_search' }],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
        store: false,
      });

      const parsed = parseJsonResponse(interaction.output_text, label);
      const citations = extractCitationUrls(interaction);
      console.log(`[${label}] Success (citations collected: ${citations.length}).`);
      return { data: sanitizeNoNullLiteral(parsed), citations };
    } catch (err) {
      lastError = err;
      console.warn(`[${label}] Attempt ${attempt} failed: ${err.message}`);
      if (attempt < maxAttempts) {
        const delayMs = 3000 * attempt;
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastError;
}

function buildYoutubePrompt(ctx, prevYoutube) {
  const prevTitle = prevYoutube?.latest_video?.title || '無';
  const prevDate = prevYoutube?.latest_video?.published_date || '無';
  return `你是一位嚴謹的台灣繁體中文（zh-TW）財經研究員。
現在的台北時間是：${ctx.dateStr}（${ctx.weekdayZh}）${ctx.timeHm}（ISO: ${ctx.isoNow}）。
過去 24 小時區間為：${ctx.iso24hAgo} 至 ${ctx.isoNow}。

請使用 Google Search 查核 YouTube 頻道「游庭皓的財經皓角」(@yutinghaofinance，節目《早晨財經速解讀》，通常週一至週五 08:30 直播) 在過去 24 小時內是否有發布最新影片或直播（請同時查核 YouTube 直播、影片、Apple Podcasts / SoundOn / KKBOX 同步上架紀錄）。

前一次系統記錄的最新一集為：${prevDate}「${prevTitle}」。

請嚴格遵守以下規則並輸出符合指定 JSON Schema 的物件：
1. 若過去 24 小時內確實有新影片或直播（例如今天 ${ctx.dateStr} 08:30 的直播）：
   - 設定 has_new_video_last_24h = true。
   - 填寫真實查證到的標題、播出日期時間、類型（直播/影片）、約略時長與觀看概況。
   - youtube_url 優先填入已查證之官方網址（若無單片直連 ID，請填 https://www.youtube.com/@yutinghaofinance/streams 並在 url_note 說明）；youtube_search_url 填入該標題的 YouTube 搜尋連結；podcast_url 填 https://podcasts.apple.com/tw/podcast/id1473187214 。
   - 整理 core_thesis（2-3 句核心主軸）、4 至 5 個結構化財經分析重點（analysis_points，嚴格對應本集標題主軸與當日真實財經新聞數據）、4 項 key_data_and_perspectives、4 項 investment_watchpoints。
   - 若無法取得完整逐字稿，source_transparency.has_full_transcript 必須為 false，誠實說明資訊範圍，絕不捏造主持人未查證之逐字原話。
   - recent_episodes_reference 填入前 1–2 期節目（皆標記 within_24h: false）。
2. 若過去 24 小時內確定無新影片更新（例如週六、週日或國定假日休播）：
   - 設定 has_new_video_last_24h = false，status_summary 清楚說明「過去 24 小時內無新影片更新」與原因（如週末休播）。
   - latest_video 設為 null。
   - recent_episodes_reference 保留最近 2 期已發布節目（within_24h: false）供讀者回顧。
3. channel 欄位保持「游庭皓的財經皓角」官方固定資訊；check_metadata.reference_date 必須為 "${ctx.dateStr}"、reference_weekday 為 "${ctx.weekdayZh}"、checked_at 為 "${ctx.isoNow}"、window_start 為 "${ctx.iso24hAgo}"、window_end 為 "${ctx.isoNow}"。
4. 全部使用繁體中文，且絕不在說明文字中出現「null」字樣。`;
}

function buildMarketPrompt(ctx) {
  return `你是一位嚴謹的台灣繁體中文（zh-TW）股匯市與總經研究員。
現在的台北時間是：${ctx.dateStr}（${ctx.weekdayZh}）${ctx.timeHm}（ISO: ${ctx.isoNow}）。

請使用 Google Search 查證最新台美股行情、總經匯市原物料數據，以及當日 7 至 9 則重點財經新聞，並輸出嚴格符合指定 JSON Schema 的物件：

重要準則（零捏造原則）：
1. 所有價格、點位、漲跌幅、日期都必須來自真實搜尋結果；查不到的數值欄位請填 JSON null，但絕對不要在 note 文字中寫出「null」字樣。
2. 清楚標註每一塊資料的真實交易日期（data_date）與盤別（session_status）：
   - **台股（taiwan_market）**：若現在是交易日盤中（如 09:30），請採用「最新早盤即時」或「前一完整交易日收盤」並明確標註 session_status（例如「早盤即時」或「前一交易日收盤」）與正確 data_date；若已收盤（13:30 後）或休市日則採用最新完整收盤。必須包含台灣加權指數（TAIEX）、櫃買指數（OTC）、最新三大法人買賣超（外資/投信/自營商/合計，單位億元）、6 檔權值與焦點股（必含 2330 台積電、2454 聯發科、2317 鴻海、2308 台達電及 2 檔焦點熱門股），以及強勢/弱勢類股各 3–4 個。
   - **美股（us_market）**：採用最新一個完整美股交易日收盤數據（標明正確 data_date 與「收盤」）。必須包含道瓊（DJI）、標普 500（SPX）、那斯達克（IXIC）、費城半導體（SOX），以及 8–9 檔焦點美股（必含 TSM 台積電 ADR 正規盤官方收盤價、NVDA、AAPL、MSFT、GOOGL、AVGO、AMZN、AMD、META）。
   - **總經匯市與原物料（macro_fx_commodities）**：依序涵蓋 usd_twd（美元兌新台幣）、dxy（美元指數）、us10y（美國 10 年期公債殖利率）、gold（黃金現貨）、wti_oil（WTI 原油）、brent_oil（布蘭特原油）、btc（比特幣）。
   - **當日重點新聞（news）**：收集 7 至 9 則最新財經與股市新聞，涵蓋台股、美股、總經、科技AI、產業；category 僅能使用「台股 / 美股 / 總經 / 科技AI / 產業」，sentiment 僅能使用「偏多 / 偏空 / 中性」；每則須含真實來源媒體名稱、時間與真實可點擊的 https:// 原始新聞連結（不可編造假網址）。
   - **market_pulse_summary**：撰寫 3–4 句精煉的繁體中文當日盤勢總評。
   - **meta**：as_of_date 為 "${ctx.dateStr}"、as_of_weekday 為 "${ctx.weekdayZh}"、generated_at 為 "${ctx.isoNow}"、timezone 為 "Asia/Taipei (UTC+8)"。`;
}

async function main() {
  const ctx = getTaipeiContext();
  console.log(`=== Finance Daily Updater | ${ctx.dateStr} (${ctx.weekdayZh}) ${ctx.timeHm} Asia/Taipei ===`);

  const existingYoutube = fs.existsSync(YOUTUBE_PATH)
    ? JSON.parse(fs.readFileSync(YOUTUBE_PATH, 'utf8'))
    : null;
  const existingMarket = fs.existsSync(MARKET_PATH)
    ? JSON.parse(fs.readFileSync(MARKET_PATH, 'utf8'))
    : null;

  if (DRY_RUN) {
    console.log('[dry-run] Validating existing JSON files against runtime assertions...');
    validateYoutubeBrief(existingYoutube);
    validateMarketBrief(existingMarket);
    console.log('[dry-run] youtube_brief.json & market_brief.json validated OK.');
    console.log(`[dry-run] Configured model: ${DEFAULT_MODEL}`);
    console.log('[dry-run] Ready for cloud execution once GEMINI_API_KEY is configured.');
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY environment variable. Add it in GitHub Repository Secrets.');
  }

  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey });

  const [ytRes, mkRes] = await Promise.all([
    runGroundedJsonInteraction(client, {
      label: 'youtube_brief',
      prompt: buildYoutubePrompt(ctx, existingYoutube),
      schema: YOUTUBE_SCHEMA,
    }),
    runGroundedJsonInteraction(client, {
      label: 'market_brief',
      prompt: buildMarketPrompt(ctx),
      schema: MARKET_SCHEMA,
    }),
  ]);

  const youtubeBrief = ytRes.data;
  const marketBrief = mkRes.data;

  // Fallback real citation URLs if any news URL looks missing
  if (mkRes.citations.length > 0 && Array.isArray(marketBrief.news)) {
    marketBrief.news.forEach((item, idx) => {
      if (!item.url || !/^https?:\/\//i.test(item.url)) {
        item.url = mkRes.citations[idx % mkRes.citations.length].url;
      }
    });
  }

  validateYoutubeBrief(youtubeBrief);
  validateMarketBrief(marketBrief);

  fs.writeFileSync(YOUTUBE_PATH, JSON.stringify(youtubeBrief, null, 2) + '\n', 'utf8');
  fs.writeFileSync(MARKET_PATH, JSON.stringify(marketBrief, null, 2) + '\n', 'utf8');

  buildSiteData();

  console.log(
    `[done] Updated data for ${ctx.dateStr}: youtube_new_24h=${youtubeBrief.has_new_video_last_24h}, news=${marketBrief.news.length}`
  );
}

main().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
