// Publishing through Upload-Post (one API, already approved by TikTok/YouTube/Meta).
// Docs: https://docs.upload-post.com  — auth header "Authorization: Apikey <key>".
// The adapter is isolated here so another provider (Blotato, Ayrshare, direct APIs) can replace it later.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.upload-post.com/api/upload';

export async function publishVideo({ file, platforms, at, caption, ayah, durationSec }, cfg) {
  const pub = cfg.publisher;
  const minLead = Date.now() + 15 * 60000;
  const when = new Date(Math.max(new Date(at).getTime(), minLead)).toISOString();

  const form = new FormData();
  form.append('video', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), path.basename(file));
  form.append('user', pub.profile);
  for (const p of platforms) form.append('platform[]', p);
  form.append('title', caption.full);
  form.append('description', caption.full);
  form.append('scheduled_date', when);
  form.append('timezone', 'UTC');
  if (platforms.includes('instagram')) { form.append('media_type', 'REELS'); form.append('share_to_feed', 'true'); }
  if (platforms.includes('facebook')) { form.append('facebook_media_type', 'REELS'); if (pub.facebookPageId) form.append('facebook_page_id', pub.facebookPageId); }
  if (platforms.includes('tiktok')) form.append('privacy_level', 'PUBLIC_TO_EVERYONE');
  if (platforms.includes('youtube')) {
    form.append('youtube_title', caption.ytTitle);
    form.append('youtube_description', caption.ytDescription);
    form.append('privacyStatus', 'public');
    for (const t of caption.tags) form.append('tags[]', t);
  }

  if (pub.dryRun || process.env.DRY_RUN === '1') {
    return { ok: true, dryRun: true, when, platforms, ayah: ayah.key, durationSec };
  }
  const key = process.env.UPLOAD_POST_API_KEY;
  if (!key) throw new Error('UPLOAD_POST_API_KEY is not set');

  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(API, { method: 'POST', headers: { Authorization: `Apikey ${key}` }, body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.success === false) throw new Error(`Upload-Post ${res.status}: ${JSON.stringify(body).slice(0, 500)}`);
      const failed = Object.entries(body.results || {}).filter(([, r]) => r && r.success === false).map(([p]) => p);
      return { ok: failed.length === 0, failed, when, response: body };
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
    }
  }
  throw lastErr;
}

export async function notify(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  console.log(text);
  if (!token || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000) }),
    });
  } catch (e) { console.error('notify failed', e.message); }
}
