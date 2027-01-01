// Read-only performance report: per-post numbers for the Facebook Page reels (Graph API) and whatever
// statistics Buffer exposes for Instagram / TikTok / YouTube posts. Writes state/analytics.json and prints a summary.
//   node scripts/analytics.mjs
import fs from 'node:fs';
import { gql, account, usage } from './lib/buffer.mjs';
import { loadConfig } from './lib/config.mjs';
import { recentUploads, youtubeReady } from './lib/youtube.mjs';
import { reelViews } from './lib/facebook.mjs';

const cfg = loadConfig();
const token = process.env.FB_PAGE_TOKEN;
const out = { at: new Date().toISOString(), facebook: [], buffer: {} };

// ── Facebook Page reels ─────────────────────────────────────────────────────────────────────────
// (watch time and reach would need the permission read_insights, which our token does not have: views, likes and comments do not)
if (token && cfg.platforms.facebook?.pageId) {
  try {
    out.facebook = await reelViews(cfg.platforms.facebook.pageId, token, 300);
    console.log(`facebook: ${out.facebook.length} reels`);
  } catch (e) { console.warn('facebook:', e.message.slice(0, 300)); }
}

// ── YouTube, straight from the channel ──────────────────────────────────────────────────────────
if (youtubeReady()) {
  try {
    out.youtube = (await recentUploads(50)).filter((v) => v.status.privacyStatus === 'public').map((v) => ({ id: v.id, at: v.snippet.publishedAt, views: Number(v.statistics?.viewCount ?? 0), likes: Number(v.statistics?.likeCount ?? 0), comments: Number(v.statistics?.commentCount ?? 0), text: v.snippet.title.slice(0, 60) }));
    console.log(`youtube: ${out.youtube.length} videos`);
  } catch (e) { console.warn('youtube:', e.message.slice(0, 200)); }
}

// ── Buffer: discover what post statistics exist, then read them ─────────────────────────────────
if (process.env.BUFFER_API_KEY) {
  try {
    const { org, channels } = await account();
    const t = await gql('query { __type(name: "Post") { fields { name type { name kind ofType { name kind ofType { name kind ofType { name kind } } } } } } }');
    const named = (ty) => { while (ty && !ty.name) ty = ty.ofType; return ty?.name; };
    const fields = t.__type.fields.map((f) => `${f.name}:${named(f.type)}`);
    console.log('buffer Post fields:', fields.join(' '));
    out.buffer.postFields = fields;
    const statField = t.__type.fields.find((f) => /^metrics$/i.test(f.name)) || t.__type.fields.find((f) => /stat|metric|insight|analytic|engag/i.test(f.name));
    let statSel = '';
    if (statField) {
      const typeName = named(statField.type);
      const st = await gql(`query { __type(name: "${typeName}") { fields { name type { name kind ofType { name kind } } } } }`);
      const scalars = (st.__type?.fields || []).filter((f) => /SCALAR|ENUM/.test(f.type.kind) || /SCALAR|ENUM/.test(f.type.ofType?.kind || '')).map((f) => f.name);
      console.log(`buffer ${typeName} all fields:`, (st.__type?.fields || []).map((f) => f.name + ':' + (f.type.kind) + '/' + (f.type.name || f.type.ofType?.name)).join(' '));
      console.log(`buffer ${statField.name} (${typeName}):`, scalars.join(' '));
      if (scalars.length) statSel = `${statField.name} { ${scalars.join(' ')} }`;
    }
    const q = await gql('query { __schema { queryType { fields { name args { name type { name kind ofType { name kind ofType { name kind } } } } } } } }');
    const postsQ = q.__schema.queryType.fields.find((f) => f.name === 'posts');
    console.log('buffer posts query args:', JSON.stringify(postsQ?.args?.map((a) => a.name + ':' + (a.type.name || a.type.ofType?.name || a.type.ofType?.ofType?.name))));
    const inputType = postsQ?.args?.find((a) => a.name === 'input')?.type;
    const inName = inputType?.name || inputType?.ofType?.name;
    if (inName) {
      const inp = await gql(`query { __type(name: "${inName}") { inputFields { name type { name kind ofType { name kind } } } } }`);
      console.log(`buffer ${inName}:`, inp.__type.inputFields.map((f) => f.name + ':' + (f.type.name || f.type.ofType?.name)).join(' '));
      const filt = inp.__type.inputFields.find((f) => f.name === 'filter');
      if (filt) {
        const fn = filt.type.name || filt.type.ofType?.name;
        const ff = await gql(`query { __type(name: "${fn}") { inputFields { name type { name kind ofType { name kind } } } } }`);
        console.log(`buffer ${fn}:`, ff.__type.inputFields.map((f) => f.name + ':' + (f.type.name || f.type.ofType?.name)).join(' '));
      }
      for (const ch of channels.filter((c) => !c.isDisconnected)) {
        try {
          const d = await gql(`query($input: ${inName}!) { posts(input: $input, first: 100) { edges { node { id status sentAt dueAt text metricsUpdatedAt ${statSel} } } } }`,
            { input: { organizationId: org.id, filter: { channelIds: [ch.id], status: ['sent'] } } });
          const rows = d.posts.edges.map((e) => e.node);
          out.buffer[ch.service] = rows.map((r) => ({ ...r, text: (r.text || '').split('\n')[0].slice(0, 50) }));
          console.log(`buffer ${ch.service}: ${rows.length} sent posts`);
        } catch (e) { console.warn(`buffer posts ${ch.service}:`, e.message.slice(0, 400)); }
      }
    }
  } catch (e) { console.warn('buffer:', e.message.slice(0, 400)); }
  console.log(`Buffer API: ${usage.calls} requests`, usage.headers['x-ratelimit-remaining'] ? `· ${usage.headers['x-ratelimit-remaining']} left this 30 days` : '');
}

fs.writeFileSync('state/analytics.json', JSON.stringify(out, null, 2));
// Summary: Facebook per day
const byDay = {};
for (const r of out.facebook) { const d = r.at?.slice(0, 10); if (!d) continue; (byDay[d] ??= { posts: 0, plays: 0 }); byDay[d].posts++; byDay[d].plays += r.views || 0; }
for (const [d, x] of Object.entries(byDay).sort().slice(-8)) console.log(`FB ${d}: ${x.posts} reels · ${x.plays} plays · ${(x.plays / x.posts).toFixed(0)} per reel`);
