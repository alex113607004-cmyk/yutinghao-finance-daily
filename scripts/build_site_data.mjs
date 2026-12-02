import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const dataDir = path.join(projectRoot, 'data');

export function getTaipeiIsoNow(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  return fmt.format(date).replace(' ', 'T') + '+08:00';
}

export function buildSiteData() {
  const marketPath = path.join(dataDir, 'market_brief.json');
  const youtubePath = path.join(dataDir, 'youtube_brief.json');
  const outputPath = path.join(dataDir, 'site_data.js');

  const market = JSON.parse(fs.readFileSync(marketPath, 'utf8'));
  const youtube = JSON.parse(fs.readFileSync(youtubePath, 'utf8'));

  const payload = {
    built_at: getTaipeiIsoNow(),
    market,
    youtube,
  };

  const jsContent =
    '// Auto-generated from data/market_brief.json & data/youtube_brief.json\n' +
    'window.FINANCE_DAILY_DATA = ' +
    JSON.stringify(payload, null, 2) +
    ';\n';

  fs.writeFileSync(outputPath, jsContent, 'utf8');
  console.log(
    `Built site_data.js at ${payload.built_at} | youtube_new_24h=${youtube.has_new_video_last_24h} | market_date=${market.meta?.as_of_date} | news=${market.news?.length ?? 0}`
  );
  return payload;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  buildSiteData();
}
