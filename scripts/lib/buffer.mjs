// Buffer API client (free plan: 1 key, 3 channels, 10 scheduled posts per channel).
// Docs: https://developers.buffer.com — GraphQL at https://api.buffer.com, uploads via tus at uploads.buffer.com.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.buffer.com';
const UPLOADS = 'https://uploads.buffer.com/uploads';

function key() {
  const k = process.env.BUFFER_API_KEY;
  if (!k) throw new Error('BUFFER_API_KEY is not set');
  return k;
}

// Buffer's free plan allows a limited number of API requests (per 15 min / 24 h / 30 days). We count our own
// calls and keep the latest rate-limit headers so every run can print how much quota is left.
export const usage = { calls: 0, headers: {} };

export async function gql(query, variables = {}) {
  for (let attempt = 1; ; attempt++) {
    usage.calls++;
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key()}` },
      body: JSON.stringify({ query, variables }),
    });
    for (const [k, v] of res.headers) if (/rate|limit|quota|retry/i.test(k)) usage.headers[k] = v;
    const body = await res.json().catch(() => ({}));
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 4000 * attempt)); continue; }
    if (!res.ok || body.errors) throw new Error(`Buffer ${res.status}: ${JSON.stringify(body.errors || body).slice(0, 600)}`);
    return body.data;
  }
}

export async function account() {
  const a = await gql('query { account { id email organizations { id name } } }');
  const org = a.account.organizations[0];
  if (!org) throw new Error('Buffer account has no organization');
  const c = await gql('query($input: ChannelsInput!) { channels(input: $input) { id name service type isLocked isDisconnected timezone } }', { input: { organizationId: org.id } });
  return { org, channels: c.channels };
}

/** Enum values we rely on, read from the live schema so a Buffer rename never breaks silently. */
export async function enums(names) {
  const out = {};
  for (const n of names) {
    try {
      const d = await gql('query($n: String!) { __type(name: $n) { enumValues { name } } }', { n });
      out[n] = (d.__type?.enumValues || []).map((e) => e.name);
    } catch (e) { out[n] = `unavailable: ${e.message.slice(0, 120)}`; }
  }
  return out;
}

const TYPE_REF = 'kind name ofType { kind name ofType { kind name ofType { kind name } } }';
const unwrap = (t) => { let required = false; while (t?.ofType) { if (t.kind === 'NON_NULL') required = true; if (t.kind === 'LIST') break; t = t.ofType; } return { ...t, required }; };

/** Fields of an input type, with their named type, enum values and whether they are required. */
export async function inputFields(typeName) {
  const d = await gql(`query($n: String!) { __type(name: $n) { inputFields { name type { ${TYPE_REF} } } } }`, { n: typeName });
  const fields = d.__type?.inputFields || [];
  const out = {};
  for (const f of fields) {
    let t = f.type, required = t.kind === 'NON_NULL', list = false;
    while (t.ofType) { if (t.kind === 'LIST') list = true; t = t.ofType; }
    out[f.name] = { type: t.name, kind: t.kind, required, list };
    if (t.kind === 'ENUM') out[f.name].values = (await enums([t.name]))[t.name];
  }
  return out;
}

/** Fields on the root Query type whose names match a pattern (to find post lookups). */
export async function queryFields(re) {
  const d = await gql(`query { __schema { queryType { fields { name args { name type { ${TYPE_REF} } } type { ${TYPE_REF} } } } } }`);
  return d.__schema.queryType.fields.filter((f) => re.test(f.name)).map((f) => ({ name: f.name, args: f.args.map((a) => `${a.name}: ${unwrap(a.type).name}`), returns: unwrap(f.type).name }));
}

/** A channel's latest posts that went out or are queued: [{ id, status, dueAt, sentAt }] (posts made by hand in Buffer too). */
export async function channelPosts(organizationId, channelId, first = 8) {
  const d = await gql('query($input: PostsInput!, $n: Int!) { posts(input: $input, first: $n) { edges { node { id status dueAt sentAt } } } }', { n: first, input: { organizationId, filter: { channelIds: [channelId], status: ['sent', 'scheduled'] } } });
  return d.posts.edges.map((e) => e.node);
}

export async function dailyLimits(channelIds, date) {
  try {
    const d = await gql('query($input: DailyPostingLimitsInput!) { dailyPostingLimits(input: $input) { channelId isAtLimit limit scheduled sent } }', { input: { channelIds, date } });
    return Object.fromEntries(d.dailyPostingLimits.map((x) => [x.channelId, x]));
  } catch (e) { console.warn('dailyPostingLimits unavailable:', e.message.slice(0, 160)); return {}; }
}

/** Single-request tus upload (files up to 100 MB). Returns the asset id. */
export async function uploadVideo(file, organizationId) {
  const size = fs.statSync(file).size;
  if (size > 100 * 1024 * 1024) throw new Error(`${path.basename(file)} is over 100 MB`);
  const b64 = (s) => Buffer.from(s).toString('base64');
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(UPLOADS, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key()}`,
        'Tus-Resumable': '1.0.0',
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Length': String(size),
        'Upload-Metadata': `filename ${b64(path.basename(file))},organizationId ${b64(organizationId)}`,
      },
      body: fs.readFileSync(file),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 201 && body.id) return body.id;
    if (attempt < 3) { await new Promise((r) => setTimeout(r, 5000 * attempt)); continue; }
    throw new Error(`Buffer upload ${res.status}: ${JSON.stringify(body).slice(0, 400)}`);
  }
}

export async function createPost(input) {
  const d = await gql(`mutation($input: CreatePostInput!) {
    createPost(input: $input) {
      ... on PostActionSuccess { post { id dueAt } }
      ... on MutationError { message }
    }
  }`, { input });
  const r = d.createPost;
  if (!r?.post) throw new Error(`createPost refused: ${r?.message || JSON.stringify(r)}`);
  return r.post;
}

/** Deletes a scheduled post. The mutation's argument shape is read from the live schema once. */
let delInfo;
export async function deletePost(id) {
  if (!delInfo) {
    const REF = 'kind name ofType { kind name ofType { kind name } }';
    const muts = (await gql(`{ __schema { mutationType { fields { name args { name type { ${REF} } } type { ${REF} } } } } }`)).__schema.mutationType.fields;
    const del = muts.find((f) => /^deletePost$/i.test(f.name)) || muts.find((f) => /delete.*post|remove.*post/i.test(f.name));
    const named = (t) => { while (t.ofType) t = t.ofType; return t; };
    const a = del.args[0], t = named(a.type), ret = named(del.type);
    let idKey = null;
    if (t.kind === 'INPUT_OBJECT') { const f = await inputFields(t.name); idKey = Object.keys(f).find((x) => /^(id|postId)$/i.test(x)); }
    const sel = ret.kind === 'SCALAR' || ret.kind === 'ENUM' ? '' : ret.kind === 'UNION' || ret.kind === 'INTERFACE' ? '{ __typename ... on MutationError { message } }' : '{ __typename }';
    delInfo = { name: del.name, arg: a.name, type: `${t.name}${a.type.kind === 'NON_NULL' ? '!' : ''}`, idKey, sel };
  }
  const v = delInfo.idKey ? { [delInfo.idKey]: id } : id;
  const d = await gql(`mutation($v: ${delInfo.type}) { ${delInfo.name}(${delInfo.arg}: $v) ${delInfo.sel} }`, { v });
  const err = d?.[delInfo.name]?.message; // Buffer answers 200 with an error inside
  if (err) throw new Error(`Buffer could not delete ${id}: ${err}`);
  return d;
}

/** Status of many posts in ONE request (GraphQL aliases): { id → { id, status, error } }. */
export async function postStatuses(ids) {
  if (!ids.length) return {};
  const q = `query { ${ids.map((id, i) => `p${i}: post(input: { id: ${JSON.stringify(id)} }) { id status dueAt sentAt error { message } }`).join(' ')} }`;
  try { const d = await gql(q); return Object.fromEntries(ids.map((id, i) => [id, d[`p${i}`]])); }
  catch { const out = {}; for (const id of ids) out[id] = await postStatus(id); return out; } // one bad id must not hide the rest
}

/** Status of one post: { id, status: scheduled|sent|error|…, error: { message } } or null. */
export async function postStatus(id) {
  try { return (await gql('query($input: PostInput!) { post(input: $input) { id status dueAt sentAt error { message } } }', { input: { id } })).post; }
  catch { return null; }
}
