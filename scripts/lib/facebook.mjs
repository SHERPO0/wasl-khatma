// Facebook Page Reels, straight through Meta's Graph API (no Buffer):
// start an upload session → send the file to rupload.facebook.com → finish (scheduled or published now).
// Needs a never-expiring Page access token in FB_PAGE_TOKEN (pages_manage_posts, pages_read_engagement, pages_show_list).
// Meta's limit: 30 API-published reels per Page in any 24 h.
import fs from 'node:fs';

const V = process.env.FB_GRAPH_VERSION || 'v27.0';
const GRAPH = `https://graph.facebook.com/${V}`;

async function call(method, url, body, headers = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { method, body, headers });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
    if (res.ok && !json.error) return json;
    const msg = json.error ? `${json.error.message} (code ${json.error.code}${json.error.error_subcode ? '/' + json.error.error_subcode : ''})` : `${res.status} ${text.slice(0, 200)}`;
    if (attempt < 3 && (res.status >= 500 || json.error?.is_transient)) { await new Promise((r) => setTimeout(r, 4000 * attempt)); continue; }
    throw new Error(`Facebook: ${msg}`);
  }
}

const form = (o) => { const f = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, String(v)); return f; };

/** Publishes (or schedules, when dueAt is ≥ 10 min ahead) a reel. Returns { videoId, scheduled }. */
export async function publishReel({ pageId, token, file, description, dueAt }) {
  const start = await call('POST', `${GRAPH}/${pageId}/video_reels`, form({ upload_phase: 'start', access_token: token }));
  const videoId = start.video_id;
  const size = fs.statSync(file).size;
  await call('POST', start.upload_url || `https://rupload.facebook.com/video-upload/${V}/${videoId}`, fs.readFileSync(file), {
    Authorization: `OAuth ${token}`, offset: '0', file_size: String(size),
  });
  const when = dueAt ? Math.floor(new Date(dueAt).getTime() / 1000) : 0;
  const schedule = when - Date.now() / 1000 >= 11 * 60;
  await call('POST', `${GRAPH}/${pageId}/video_reels`, form({
    upload_phase: 'finish', video_id: videoId, access_token: token, description,
    video_state: schedule ? 'SCHEDULED' : 'PUBLISHED', scheduled_publish_time: schedule ? when : undefined,
  }));
  return { videoId, scheduled: schedule };
}

/** removes a scheduled (or failed) reel of ours */
export const deleteReel = (videoId, token) => call('DELETE', `${GRAPH}/${videoId}?access_token=${encodeURIComponent(token)}`);

/** Status in the same shape as Buffer's: { status: scheduled|sent|error|processing, error: { message } } */
export async function reelStatus(videoId, token) {
  try {
    const d = await call('GET', `${GRAPH}/${videoId}?fields=status&access_token=${encodeURIComponent(token)}`);
    const s = d.status || {};
    const phases = [s.uploading_phase, s.processing_phase, s.publishing_phase].filter(Boolean);
    const err = phases.find((p) => p.status === 'error') || (s.video_status === 'error' ? s : null);
    if (err) return { status: 'error', error: { message: err.errors?.[0]?.message || err.error?.message || 'Facebook processing error' } };
    if (s.publishing_phase?.publish_status === 'published' || s.publishing_phase?.status === 'complete' && s.video_status === 'ready') return { status: 'sent' };
    if (s.publishing_phase?.publish_status === 'scheduled') return { status: 'scheduled' };
    return { status: 'processing' };
  } catch (e) {
    return /token|session|OAuth|permission/i.test(e.message) ? { status: 'error', error: { message: e.message } } : null;
  }
}

/** the newest reels with their numbers: [{ id, at, seconds, views, likes, comments, text }] (at = when it was uploaded, not when it went out) */
export async function reelViews(pageId, token, limit = 100) {
  const out = []; let after = '';
  while (out.length < limit) {
    const d = await call('GET', `${GRAPH}/${pageId}/video_reels?fields=id,created_time,length,description,views,likes.limit(0).summary(true),comments.limit(0).summary(true)&limit=${Math.min(50, limit - out.length)}${after}&access_token=${encodeURIComponent(token)}`);
    for (const r of d.data || []) out.push({ id: r.id, at: r.created_time, seconds: r.length, views: r.views ?? null, likes: r.likes?.summary?.total_count ?? null, comments: r.comments?.summary?.total_count ?? null, text: (r.description || '').split('\n')[0].slice(0, 60) });
    const next = d.paging?.next && d.paging.cursors?.after;
    if (!next || !d.data?.length) break;
    after = `&after=${next}`;
  }
  return out;
}

/** when the permission behind the key stops working (ms), or null when Meta gives no date */
export async function accessUntil(token) {
  try { const d = (await call('GET', `${GRAPH}/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(token)}`)).data; const t = [d.expires_at, d.data_access_expires_at].filter((x) => x > 0); return t.length ? Math.min(...t) * 1000 : null; } catch { return null; }
}

// ── can people see them? ───────────────────────────────────────────────────────────────────────────
// What a Meta app posts while it is in «Development» mode is shown to nobody but the people who run the app, and the API still says
// «published». From 16 December to 1 January 119 reels went out like that. So now and then the newest one is opened the way a visitor who is not
// signed in would: its page has the video or it has not.
const VISITOR = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9',
  'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none', 'sec-fetch-user': '?1', 'upgrade-insecure-requests': '1' };
export async function visitorSees(videoId) {
  try {
    const r = await fetch(`https://www.facebook.com/watch/?v=${videoId}`, { headers: VISITOR, signal: AbortSignal.timeout(20000) }), t = await r.text();
    if (!r.ok || /\/login/.test(r.url)) return null;
    return /playable_url|progressive_url|browser_native/.test(t) && /<meta property="og:/.test(t);
  } catch { return null; }
}
/**
 * true = visitors see our reels, false = hidden, null = cannot be told today. control: a reel known to be public (shared by hand); when even that one
 * does not open, Facebook changed its pages and the answer means nothing. ids: our newest published reels, one visible is enough
 */
export async function reelsPublic(ids, control) {
  if (!ids.length || (await visitorSees(control)) !== true) return null;
  const seen = [];
  for (const id of ids) { const s = await visitorSees(id); if (s === true) return true; seen.push(s); }
  return seen.every((s) => s === false) ? false : null;
}
