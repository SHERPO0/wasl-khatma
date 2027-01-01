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
if (youtubeReady()) {
  await show('youtube:', () => youtubeChannel());
  await show('youtube videos:', async () => (await recentUploads(50)).map((v) => [v.id, v.snippet.publishedAt, v.statistics?.viewCount, v.statistics?.likeCount, v.contentDetails?.duration, v.contentDetails?.regionRestriction ? 'REGION' : '', v.status.privacyStatus]));
}
