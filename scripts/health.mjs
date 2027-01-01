// Read-only check-up of the platforms we post to directly: followers, rights matches on recent Facebook reels, which Facebook numbers can be
// read today (Meta renames them often), and the YouTube channel.      node scripts/health.mjs
import { loadConfig } from './lib/config.mjs';
import { youtubeReady, youtubeChannel, recentUploads } from './lib/youtube.mjs';

const cfg = loadConfig(), V = process.env.FB_GRAPH_VERSION || 'v27.0', token = process.env.FB_PAGE_TOKEN, page = cfg.platforms.facebook.pageId;
const graph = async (path) => { const r = await fetch(`https://graph.facebook.com/${V}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`); const j = await r.json(); if (j.error) throw new Error(`${j.error.message} (code ${j.error.code})`); return j; };
const show = async (label, f) => { try { console.log(label, JSON.stringify(await f()).slice(0, 1800)); } catch (e) { console.log(label, '✖', e.message.slice(0, 260)); } };
if (token) {
  await show('page:', () => graph(`${page}?fields=name,followers_count,fan_count,category,is_published,verification_status,about,website,link`));
  await show('page extra:', () => graph(`${page}?fields=instagram_business_account,connected_instagram_account,has_transitioned_to_new_page_experience`));
  const reels = (await graph(`${page}/video_reels?fields=id,created_time,length,views,status,published,description,permalink_url,post_id,privacy,copyright_monitoring_status&limit=8`).catch(async (e) => { console.log('reels with all fields ✖', e.message.slice(0, 200)); return graph(`${page}/video_reels?fields=id,created_time,length,views,status,published&limit=8`); })).data || [];
  for (const r of reels) console.log('reel', JSON.stringify({ ...r, description: undefined }).slice(0, 700));
  const old = reels.find((r) => Date.now() - Date.parse(r.created_time) > 36 * 3600e3) || reels.at(-1);
  await show('insights (all):', async () => ((await graph(`${old.id}/video_insights`)).data || []).map((m) => [m.name, m.values?.[0]?.value]));
  for (const m of ['blue_reels_play_count', 'fb_reels_total_plays', 'fb_reels_replay_count', 'post_video_avg_time_watched', 'post_video_view_time', 'post_video_social_actions', 'post_video_likes_by_reaction_type', 'post_video_followers', 'post_impressions_unique', 'post_media_view', 'post_total_media_view_unique', 'post_video_retention_graph'])
    await show(`  ${m}:`, async () => ((await graph(`${old.id}/video_insights?metric=${m}`)).data || []).map((x) => x.values?.[0]?.value));
  for (const m of ['page_follows', 'page_media_view', 'page_total_media_view_unique', 'page_post_engagements', 'page_video_views', 'page_impressions_unique', 'page_daily_follows_unique'])
    await show(`  page ${m}:`, async () => ((await graph(`${page}/insights?metric=${m}&period=day&date_preset=last_14d`)).data || []).map((x) => x.values?.map((v) => v.value)));
}
if (token) {
  // who can see our reels? the ones shared by hand (before 2026-12-16 15:40Z) against the ones our own Meta app publishes
  await show('token:', async () => { const d = (await graph(`debug_token?input_token=${encodeURIComponent(token)}`)).data || {}; return { app: d.application, app_id: d.app_id, type: d.type, valid: d.is_valid, expires_at: d.expires_at, data_access_expires_at: d.data_access_expires_at, scopes: d.scopes }; });
  await show('app:', () => graph('app?fields=id,name,link,category'));
  const all = []; let next = `${page}/video_reels?fields=id,created_time,length,views&limit=50`;
  for (let i = 0; i < 4 && next; i++) { const j = await graph(next).catch((e) => { console.log('list ✖', e.message.slice(0, 200)); return {}; }); all.push(...(j.data || [])); next = j.paging?.cursors?.after && j.data?.length ? `${page}/video_reels?fields=id,created_time,length,views&limit=50&after=${j.paging.cursors.after}` : null; }
  all.sort((a, b) => a.created_time.localeCompare(b.created_time));
  const cut = Date.parse('2026-12-16T15:40:00Z'), hand = all.filter((r) => Date.parse(r.created_time) < cut), own = all.filter((r) => Date.parse(r.created_time) >= cut);
  console.log(`reels listed: ${all.length}; by hand ${hand.length}, by our app ${own.length}`);
  const ua = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'accept-language': 'en-US,en;q=0.9' };
  const seen = async (url) => { try { const r = await fetch(url, { headers: ua, redirect: 'follow' }); const t = await r.text(); return { http: r.status, kb: Math.round(t.length / 1024), video: /\.mp4|playable_url|browser_native|hd_src|sd_src/.test(t), gone: /no longer available|isn't available|unavailable|may have been removed|not available|content_not_found/i.test(t), login: /\/login\//.test(r.url), title: (t.match(/<meta property="og:title" content="([^"]{0,60})/) || [])[1] || (t.match(/<title[^>]*>([^<]{0,60})/) || [])[1] }; } catch (e) { return { err: String(e).slice(0, 80) }; } };
  const spread = (list, n) => list.filter((_, k) => k % Math.max(1, Math.floor(list.length / n)) === 0).slice(0, n);
  const tally = {};
  for (const [name, list] of [['hand', hand], ['app ', [...spread(own, 16), ...own.slice(-2)]]]) for (const r of list) {
    let embeddable = null;
    const post = await graph(`${r.id}?fields=post_id,embeddable,embed_html`).then((v) => { embeddable = `${v.embeddable}/${v.embed_html ? 'html' : '-'}`; return graph(`${page}_${v.post_id}?fields=application,is_eligible_for_promotion`); }).catch((e) => ({ err: e.message.slice(0, 100) }));
    const url = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(`https://www.facebook.com/reel/${r.id}`)}&show_text=false`;
    const t = await fetch(url, { headers: ua }).then((x) => x.text()).catch((e) => `error ${e}`);
    const open = /playable_url|browser_native|hd_src|sd_src|\.mp4/.test(t);
    const words = t.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 130);
    (tally[name] ??= []).push(open);
    const w = await fetch(`https://www.facebook.com/watch/?v=${r.id}`, { headers: { ...ua, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none', 'sec-fetch-user': '?1', 'upgrade-insecure-requests': '1' } }).then(async (x) => { const y = await x.text(); return `${x.status} ${Math.round(y.length / 1024)}KB ${/login/.test(x.url) ? 'login' : ''} og=${((y.match(/<meta property="og:(?:title|description)" content="([^"]{0,50})/) || [])[1] || '-')} play=${/playable_url|browser_native|progressive_url/.test(y)}`; }).catch((e) => `err ${String(e).slice(0, 60)}`);
    console.log('see', name, r.created_time.slice(0, 16), `views ${r.views}`, `watch page: ${w} |`, `app=${post.application?.name || '-'}`, `promo=${post.is_eligible_for_promotion}`, `embeddable=${embeddable}`, open ? 'PUBLIC' : 'hidden', `| ${words}`);
  }
  for (const [k, v] of Object.entries(tally)) console.log('see total', k, `${v.filter(Boolean).length} of ${v.length} can be seen without signing in`);
}
if (process.env.BUFFER_API_KEY) {
  // are the Instagram and TikTok posts there for someone who is not signed in? (posts with views against posts without)
  const { gql, account } = await import('./lib/buffer.mjs');
  const { org, channels } = await account();
  const t = (await gql('query($n: String!) { __type(name: $n) { fields { name args { name } type { kind name ofType { kind name } } } } }', { n: 'Channel' })).__type;
  console.log('open channel fields', (t?.fields || []).map((f) => `${f.name}:${f.type.name || f.type.ofType?.name}`).join(' '));
  for (const service of ['instagram']) {
    const ch = channels.find((c) => c.service === service); if (!ch) continue;
    const d = await gql('query($input: PostsInput!) { posts(input: $input, first: 50) { edges { node { id sentAt externalLink metrics { type value } } } } }', { input: { organizationId: org.id, filter: { channelIds: [ch.id], status: ['sent'] } } }).catch((e) => { console.log(service, '✖', e.message.slice(0, 200)); return null; });
    const rows = (d?.posts.edges || []).map((e) => e.node).map((n) => ({ ...n, views: (n.metrics || []).find((m) => m.type === 'views')?.value ?? null }));
    const some = service === 'instagram' ? [...rows.filter((r) => r.views > 5), ...rows.filter((r) => !(r.views > 5)).filter((_, i) => i % 5 === 0)] : rows.slice(0, 14);
    for (const r of some) {
      let out;
      if (service === 'tiktok') out = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(r.externalLink.replace('//tiktok.com', '//www.tiktok.com'))}`).then(async (x) => ({ http: x.status, t: (await x.text()).slice(0, 60) })).catch((e) => ({ err: String(e).slice(0, 80) }));
      else out = await fetch(r.externalLink, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'none', 'sec-fetch-user': '?1', 'upgrade-insecure-requests': '1' } }).then(async (x) => { const t = await x.text(); const og = (k) => (t.match(new RegExp(`<meta (?:property|name)="${k}" content="([^"]{0,140})`)) || [])[1] || '-'; return { http: x.status, login: /accounts\/login/.test(x.url), kb: Math.round(t.length / 1024), video: /video_versions|video_url|\.mp4/.test(t), title: og('og:title'), desc: og('description') }; }).catch((e) => ({ err: String(e).slice(0, 80) }));
      console.log('open', service, r.sentAt.slice(0, 16), `views ${r.views}`, r.externalLink, JSON.stringify(out));
    }
  }
}
if (youtubeReady()) {
  await show('youtube:', () => youtubeChannel());
  await show('youtube videos:', async () => (await recentUploads(50)).map((v) => [v.id, v.snippet.publishedAt, v.statistics?.viewCount, v.statistics?.likeCount, v.contentDetails?.duration, v.contentDetails?.regionRestriction ? 'REGION' : '', v.status.privacyStatus]));
}
