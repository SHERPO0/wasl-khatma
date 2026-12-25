// Lists posts waiting in Buffer that our state does not know about, and failed ones still sitting there; deletes only the ids passed explicitly.
//   node scripts/orphans.mjs [postId,postId]
import fs from 'node:fs';
import { gql, account, deletePost } from './lib/buffer.mjs';
const del = new Set((process.argv[2] || '').split(',').filter(Boolean));
const state = JSON.parse(fs.readFileSync('state/publish.json', 'utf8'));
const known = new Set(Object.values(state.platforms).flatMap((p) => [...p.scheduled, ...(p.specials || [])].map((x) => x.postId)));
const { org, channels } = await account();
for (const ch of channels.filter((c) => !c.isDisconnected)) {
  const d = await gql('query($input: PostsInput!) { posts(input: $input, first: 50) { edges { node { id status dueAt createdAt text } } } }', { input: { organizationId: org.id, filter: { channelIds: [ch.id], status: ['scheduled', 'error'] } } });
  for (const { node: p } of d.posts.edges) {
    const mine = known.has(p.id);
    console.log(`queue ${ch.service} ${p.id} ${p.status} due ${p.dueAt} created ${p.createdAt} ${mine ? 'known' : 'ORPHAN'} | ${(p.text || '').replace(/\s+/g, ' ').slice(0, 160)}`);
    if ((!mine || p.status === 'error') && del.has(p.id)) { await deletePost(p.id); console.log(`  deleted ${p.id}`); }
  }
}
