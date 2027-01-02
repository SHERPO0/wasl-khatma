// A read-only check-up of the accounts: are our posts really there for someone who is not signed in, and do the connections work?
//   node scripts/health.mjs
import fs from 'node:fs';
import { loadConfig } from './lib/config.mjs';
import { account, gql } from './lib/buffer.mjs';
import { youtubeReady, youtubeChannel, recentUploads } from './lib/youtube.mjs';
import { reelsPublic, reelViews, visitorSees } from './lib/facebook.mjs';

const cfg = loadConfig(), token = process.env.FB_PAGE_TOKEN, fb = cfg.platforms.facebook;
const show = async (label, f) => { try { console.log(label, JSON.stringify(await f())); } catch (e) { console.log(label, '✖', String(e.message).slice(0, 260)); } };
const state = JSON.parse(fs.readFileSync('state/publish.json', 'utf8')).platforms;

if (token) {
  const graph = async (path) => { const r = await fetch(`https://graph.facebook.com/${process.env.FB_GRAPH_VERSION || 'v27.0'}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`), j = await r.json(); if (j.error) throw new Error(`${j.error.message} (code ${j.error.code})`); return j; };
  await show('facebook page:', () => graph(`${fb.pageId}?fields=name,followers_count,is_published`));
  await show('facebook key:', async () => { const d = (await graph(`debug_token?input_token=${encodeURIComponent(token)}`)).data; return { app: d.application, valid: d.is_valid, scopes: d.scopes, data_access_until: new Date(d.data_access_expires_at * 1000).toISOString().slice(0, 10) }; });
  await show('facebook, the newest five:', async () => (await reelViews(fb.pageId, token, 5)).map((r) => [r.at, r.views, r.likes, r.comments]));
  const out = ['scheduled', 'specials', 'scenes'].flatMap((k) => state.facebook[k] || []).filter((x) => x.ok).sort((a, b) => b.dueAt.localeCompare(a.dueAt)).slice(0, 3);
  await show('facebook, can a visitor see what we post?', async () => ({ true: 'yes', false: 'NO: the Meta app is not live', null: 'could not be told' })[await reelsPublic(out.map((x) => x.postId), fb.publicControl)]);
  await show('facebook, older reels a visitor can see:', async () => { const old = (await reelViews(fb.pageId, token, 200)).slice(5), some = old.filter((_, i) => i % Math.ceil(old.length / 15) === 0), seen = await Promise.all(some.map((r) => visitorSees(r.id))); return `${seen.filter((x) => x === true).length} of ${some.length}`; });
}
if (youtubeReady()) {
  await show('youtube:', () => youtubeChannel(cfg.platforms.youtube.channelId));
  await show('youtube, the newest ten:', async () => (await recentUploads(10)).map((v) => [v.id, v.snippet.publishedAt, v.status.privacyStatus, v.status.publishAt || '', Number(v.statistics?.viewCount), Number(v.statistics?.likeCount)]));
}
if (process.env.BUFFER_API_KEY) {
  const { org, channels } = await account();
  for (const c of channels) console.log(`buffer: ${c.service} · ${c.name}${c.isLocked ? ' (locked)' : ''}${c.isDisconnected ? ' (DISCONNECTED)' : ''}`);
  const ch = channels.find((c) => c.service === 'tiktok');
  if (ch) await show('tiktok, are the newest six public?', async () => {
    const d = await gql('query($input: PostsInput!) { posts(input: $input, first: 6) { edges { node { sentAt externalLink metrics { type value } } } } }', { input: { organizationId: org.id, filter: { channelIds: [ch.id], status: ['sent'] } } });
    return Promise.all(d.posts.edges.map(async ({ node: n }) => [n.sentAt.slice(0, 16), (await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(n.externalLink.replace('//tiktok.com', '//www.tiktok.com'))}`)).ok ? 'public' : 'NOT FOUND', (n.metrics || []).find((m) => m.type === 'views')?.value ?? null]));
  });
}
