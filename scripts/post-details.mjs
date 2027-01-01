// Link, state and error of the latest posts (read-only).   node scripts/post-details.mjs [youtube,tiktok,instagram,facebook]
import fs from 'node:fs';
import { gql, account, dailyLimits } from './lib/buffer.mjs';
import { reelStatus } from './lib/facebook.mjs';
import { recentUploads, youtubeReady, youtubeChannel } from './lib/youtube.mjs';

const asked = (process.argv[2] || '').split(',').map((x) => x.trim()).filter((x) => /^(youtube|tiktok|instagram|facebook)$/.test(x));
const services = asked.length ? asked : ['youtube', 'tiktok', 'instagram', 'facebook'];
const { org, channels } = await account();
const T = async (n) => (await gql('query($n: String!) { __type(name: $n) { kind fields { name type { kind name ofType { kind name ofType { kind name } } } } possibleTypes { name } } }', { n })).__type;
const base = (t) => (t.ofType ? base(t.ofType) : t);
const scalars = async (n) => { const t = await T(n); const out = []; for (const f of t?.fields || []) { const b = base(f.type); if (['SCALAR', 'ENUM'].includes(b.kind)) out.push(f.name); } return out.join(' '); };
const errorSel = await scalars('PostPublishingError') || '__typename';
const meta = services.length === 1 ? await T('PostMetadata') : null; // the platform's own settings only when one platform is asked for
for (const service of services) {
  if (service === 'facebook') { // posted directly through Meta: Buffer does not know these
    const st = JSON.parse(fs.readFileSync('state/publish.json', 'utf8')).platforms.facebook;
    for (const x of [...(st.scheduled || []), ...(st.specials || [])].sort((a, b) => b.dueAt.localeCompare(a.dueAt)).slice(0, 8)) console.log('facebook ' + JSON.stringify({ key: x.id || x.key, dueAt: x.dueAt, ...(await reelStatus(x.postId, process.env.FB_PAGE_TOKEN)), link: `https://www.facebook.com/reel/${x.postId}` }));
    continue;
  }
  if (service === 'youtube' && youtubeReady()) { // posted directly through Google
    console.log('youtube channel ' + JSON.stringify(await youtubeChannel()));
    for (const v of await recentUploads(15, 'snippet,status,statistics,contentDetails,fileDetails')) console.log('youtube ' + JSON.stringify({ id: v.id, title: v.snippet.title.slice(0, 60), at: v.snippet.publishedAt, ...v.status, views: v.statistics?.viewCount, len: v.contentDetails?.duration, file: v.fileDetails?.fileName, ms: v.fileDetails?.durationMs }));
    continue;
  }
  const ch = channels.find((c) => c.service === service);
  if (!ch) { console.log(`${service}: no such channel in Buffer`); continue; }
  if (services.length === 1) { // how many posts Buffer takes a day on this channel, and how many went out
    for (const back of [3, 2, 1, 0, -1]) { const day = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10); console.log(`${service} limit ${day}T12:00Z ` + JSON.stringify((await dailyLimits([ch.id], `${day}T12:00:00.000Z`))[ch.id] || null)); }
  }
  const own = services.length === 1 ? (await scalars('Post')).split(' ').filter((f) => !['id', 'status', 'sentAt', 'dueAt', 'externalLink'].includes(f)).join(' ') : '';
  const mine = (meta?.possibleTypes || []).find((p) => p.name.toLowerCase().includes(service));
  const metaSel = mine ? `metadata { __typename ... on ${mine.name} { ${await scalars(mine.name)} } }` : '';
  const d = await gql(`query($input: PostsInput!) { posts(input: $input, first: ${services.length === 1 ? 12 : 6}) { edges { node { id status sentAt dueAt externalLink ${own} error { ${errorSel} } ${metaSel} } } } }`,
    { input: { organizationId: org.id, filter: { channelIds: [ch.id], status: ['sent', 'error', 'scheduled'] } } });
  for (const { node } of d.posts.edges) console.log(`${service} ` + JSON.stringify(node));
}
