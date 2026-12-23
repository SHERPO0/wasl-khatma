// Link, privacy, error and platform settings of a channel's latest sent posts (read-only).   node scripts/post-details.mjs youtube
import { gql, account } from './lib/buffer.mjs';
const service = process.argv[2] || 'youtube';
const { org, channels } = await account();
const ch = channels.find((c) => c.service === service);
const T = async (n) => (await gql('query($n: String!) { __type(name: $n) { kind fields { name type { kind name ofType { kind name ofType { kind name } } } } possibleTypes { name } } }', { n })).__type;
const base = (t) => (t.ofType ? base(t.ofType) : t);
const scalars = async (n) => { const t = await T(n); const out = []; for (const f of t?.fields || []) { const b = base(f.type); if (['SCALAR', 'ENUM'].includes(b.kind)) out.push(f.name); } return out.join(' '); };
const meta = await T('PostMetadata');
const mine = (meta?.possibleTypes || []).find((p) => p.name.toLowerCase().includes(service));
const metaSel = mine ? `metadata { __typename ... on ${mine.name} { ${await scalars(mine.name)} } }` : '';
const d = await gql(`query($input: PostsInput!) { posts(input: $input, first: 12) { edges { node { id status sentAt dueAt externalLink sharedNow shareMode schedulingType via error { ${await scalars('PostPublishingError') || '__typename'} } ${metaSel} } } } }`,
  { input: { organizationId: org.id, filter: { channelIds: [ch.id], status: ['sent', 'error'] } } });
for (const { node } of d.posts.edges) console.log('post ' + JSON.stringify(node));
