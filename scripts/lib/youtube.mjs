// YouTube Shorts straight through the YouTube Data API v3 (no Buffer): since the end of December 2026 Buffer's free plan no longer
// publishes to YouTube by itself. A video is uploaded private with a `publishAt`; YouTube makes it public at that time.
// Secrets: YT_CLIENT_ID, YT_CLIENT_SECRET (a Google Cloud OAuth client) and YT_REFRESH_TOKEN (the channel's permission, scope
// https://www.googleapis.com/auth/youtube). The OAuth app must be «In production»: in «Testing» the permission dies after 7 days.
// Quota: 100 uploads a day per project; every other call here costs 1 unit of 10,000 (a delete costs 50).
import fs from 'node:fs';

const API = 'https://www.googleapis.com';
const need = ['YT_CLIENT_ID', 'YT_CLIENT_SECRET', 'YT_REFRESH_TOKEN'];
export const youtubeMissing = () => need.filter((k) => !process.env[k]?.trim());
export const youtubeReady = () => youtubeMissing().length === 0;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null;
async function access() {
  if (token && token.until > Date.now() + 60000) return token.value;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
      client_id: process.env.YT_CLIENT_ID.trim(), client_secret: process.env.YT_CLIENT_SECRET.trim(), refresh_token: process.env.YT_REFRESH_TOKEN.trim(), grant_type: 'refresh_token' }) });
    const j = await res.json().catch(() => ({}));
    if (j.access_token) { token = { value: j.access_token, until: Date.now() + (j.expires_in || 3600) * 1000 }; return token.value; }
    if (attempt < 3 && res.status >= 500) { await pause(4000 * attempt); continue; }
    throw new Error(`YouTube login: ${j.error || res.status} ${j.error_description || ''}`.trim());
  }
}

const reason = (j, res) => `${j?.error?.errors?.[0]?.reason || res.status}: ${(j?.error?.message || res.statusText || '').replace(/<[^>]+>/g, '').slice(0, 200)}`;
async function call(method, url, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url.startsWith('http') ? url : `${API}/youtube/v3/${url}`, { method, headers: { authorization: `Bearer ${await access()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    if (res.status === 204) return {};
    const j = await res.json().catch(() => null);
    if (res.ok) return j;
    if (attempt < 3 && res.status >= 500) { await pause(4000 * attempt); continue; }
    throw new Error(`YouTube ${reason(j, res)}`);
  }
}

/** the channel this permission belongs to: { id, name } (throws when the login no longer works). One Google account can hold several channels and a
 *  permission is for one of them only: given the expected id, any other channel is refused, so a video can never land on the wrong one */
export async function youtubeChannel(expected) {
  const c = (await call('GET', 'channels?part=snippet&mine=true')).items?.[0];
  if (!c) throw new Error('YouTube: this Google account has no channel');
  if (expected && c.id !== expected) throw new Error(`YouTube: the permission (YT_REFRESH_TOKEN) is for another channel, «${c.snippet.title}»: give it again and choose the right channel`);
  return { id: c.id, name: c.snippet.title };
}

/** the request body of an upload: public now, or at dueAt */
export function videoResource({ title, description, tags, dueAt }) {
  const later = dueAt && new Date(dueAt).getTime() > Date.now() + 60000;
  return {
    snippet: { title: title.replace(/[<>]/g, '').slice(0, 100), description: description.replace(/[<>]/g, ''), tags, categoryId: '27', defaultLanguage: 'ar', defaultAudioLanguage: 'ar' },
    status: { privacyStatus: later ? 'private' : 'public', ...(later ? { publishAt: new Date(dueAt).toISOString() } : {}), selfDeclaredMadeForKids: false, embeddable: true },
  };
}

/** Uploads a Short that goes public at dueAt. Returns its video id. */
export async function publishShort({ file, ...info }) {
  const size = fs.statSync(file).size, bytes = fs.readFileSync(file);
  const start = await fetch(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=true`, {
    method: 'POST', headers: { authorization: `Bearer ${await access()}`, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(size) },
    body: JSON.stringify(videoResource(info)),
  });
  const session = start.headers.get('location');
  if (!start.ok || !session) throw new Error(`YouTube upload ${reason(await start.json().catch(() => null), start)}`);
  // one session is one video: after a broken connection it is asked how much it has and goes on from there, so nothing is uploaded twice
  let from = 0;
  for (let attempt = 1; ; attempt++) {
    let res = null;
    try { res = await fetch(session, { method: 'PUT', headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${from}-${size - 1}/${size}` }, body: bytes.subarray(from) }); } catch (e) { if (attempt >= 6) throw e; }
    if (res?.ok) return (await res.json()).id;
    if (res && res.status !== 308 && res.status < 500) throw new Error(`YouTube upload ${reason(await res.json().catch(() => null), res)}`);
    if (attempt >= 6) throw new Error('YouTube upload: the connection kept breaking');
    await pause(3000 * attempt);
    const q = await fetch(session, { method: 'PUT', headers: { 'content-range': `bytes */${size}` } }).catch(() => null);
    if (q?.ok) return (await q.json()).id;
    if (q?.status === 308) from = Number(q.headers.get('range')?.split('-')[1] ?? -1) + 1;
  }
}

export const deleteShort = (id) => call('DELETE', `videos?id=${id}`);

/** what the videos answer: { id: item } for up to any number of ids (50 per call) */
export async function videoItems(ids, part = 'status') {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) for (const v of (await call('GET', `videos?part=${part}&maxResults=50&id=${ids.slice(i, i + 50).join(',')}`)).items || []) out[v.id] = v;
  return out;
}
/** the same shape as Buffer's status. No answer (login or network trouble) is null, «unknown», never an error: a video that did go out must not be posted again */
export async function shortStatus(id) {
  try {
    const v = (await videoItems([id]))[id], s = v?.status;
    if (!v) return { status: 'error', error: { message: 'the video is no longer on the channel' } };
    if (['failed', 'rejected', 'deleted'].includes(s.uploadStatus)) return { status: 'error', error: { message: `YouTube ${s.uploadStatus}: ${s.failureReason || s.rejectionReason || ''}` } };
    if (s.privacyStatus === 'public') return { status: 'sent' };
    return { status: s.publishAt ? 'scheduled' : 'processing' };
  } catch (e) { console.warn(`  youtube ${id}: ${e.message.slice(0, 140)}`); return null; }
}

/** the channel's newest uploads, with their numbers and (the owner only) the uploaded file's name and exact length */
export async function recentUploads(max = 50, part = 'snippet,status,statistics,contentDetails') {
  const up = (await call('GET', 'channels?part=contentDetails&mine=true')).items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  const ids = ((await call('GET', `playlistItems?part=contentDetails&maxResults=${Math.min(50, max)}&playlistId=${up}`)).items || []).map((x) => x.contentDetails.videoId);
  const got = await videoItems(ids, part);
  return ids.map((id) => got[id]).filter(Boolean);
}
