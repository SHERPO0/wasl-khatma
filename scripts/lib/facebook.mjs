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
