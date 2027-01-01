// Writes down the views of the last days' videos, every publisher run (lib/pulse.mjs): that is how the audience's own hours are found.
//   node scripts/pulse.mjs
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { readLedger } from './lib/learn.mjs';
import { logPulse } from './lib/pulse.mjs';
import { recentUploads, youtubeReady } from './lib/youtube.mjs';
import { reelViews } from './lib/facebook.mjs';

const cfg = loadConfig(), due = new Map(readLedger().map((p) => [`${p.platform}|${p.postId}`, p.dueAt]));
if (cfg.platforms.youtube?.direct && youtubeReady()) {
  try {
    const v = (await recentUploads(50, 'snippet,status,statistics')).filter((x) => x.status.privacyStatus === 'public');
    console.log(`pulse: ${logPulse('youtube', v.map((x) => ({ id: x.id, at: due.get(`youtube|${x.id}`) || x.snippet.publishedAt, views: Number(x.statistics?.viewCount ?? 0) })))} youtube videos`);
  } catch (e) { console.warn('pulse youtube:', e.message.slice(0, 160)); }
}
// Facebook only once visitors can see our reels: until then the few views are our own
const fb = cfg.platforms.facebook, open = fs.existsSync('state/publish.json') && JSON.parse(fs.readFileSync('state/publish.json', 'utf8')).platforms.facebook?.publicSince;
if (fb?.enabled && open && process.env.FB_PAGE_TOKEN) {
  try {
    const v = (await reelViews(fb.pageId, process.env.FB_PAGE_TOKEN, 40)).filter((x) => due.has(`facebook|${x.id}`));
    console.log(`pulse: ${logPulse('facebook', v.map((x) => ({ id: x.id, at: due.get(`facebook|${x.id}`), views: x.views })))} facebook reels`);
  } catch (e) { console.warn('pulse facebook:', e.message.slice(0, 160)); }
}
