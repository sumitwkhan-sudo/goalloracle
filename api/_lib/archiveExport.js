// Archive export — the one-time "take everything with you" tool used before
// the site is switched off. Superadmin-only (gated in api/admin.js).
//
// Design goals, in order:
//   1. Complete. Root collections are discovered with listCollections() (not
//      a hardcoded list), subcollections are discovered per document, and the
//      subcollection names the code is known to use are always exported even
//      if discovery finds none. Every export is paged by document ID so each
//      document is read exactly once.
//      Known limit: a subcollection whose name is NOT in KNOWN_SUBCOLLECTIONS
//      and which exists only under deleted parent documents is invisible to
//      both routes. The codebase writes no such subcollection.
//   2. Lossless. Firestore-only types (timestamps, geopoints, references,
//      bytes) are written as tagged objects so a restore can rebuild them.
//   3. Checkable. Counts are taken server-side (count() aggregation) so the
//      client can reconcile "how many exist" against "how many I received".
//   4. Read-only. Nothing here writes user data. The only writes are the
//      audit-log rows and, for the seal action, a saved copy of the rules.
//
// Pure helpers (serializeValue, isValidCollectionId, isSealedRules) are unit
// tested; the query paths are integration tested against the Firestore
// emulator (see archiveExport.emulator.test.js).

import { FieldPath, FieldValue, Timestamp, GeoPoint, DocumentReference } from 'firebase-admin/firestore';

// Subcollection names the codebase writes. Exported unconditionally as
// collection groups so documents under a deleted ("phantom") parent — which
// per-document discovery can't see — are still captured.
export const KNOWN_SUBCOLLECTIONS = ['members', 'private', 'scores'];

// Page sizing. Vercel caps a function response at ~4.5 MB and a single
// Firestore document at 1 MiB, so a byte budget well under the cap plus
// "always include at least one document" can never overflow or stall.
export const MAX_PAGE_DOCS = 400;
export const PAGE_BYTE_BUDGET = 2_500_000;
// A page also stops after this long, well inside the 60 s function limit.
export const PAGE_TIME_BUDGET_MS = 20_000;
const DISCOVERY_CONCURRENCY = 40;

// Marker comment baked into the sealed ruleset so we can recognise it later.
export const SEAL_MARKER = 'GOALORACLE-ARCHIVE-SEAL';
export const SEALED_RULES = `rules_version = '2';
// ${SEAL_MARKER}
// GoalOracle is archived. Every client read and write is denied. Server-side
// admin access (Firebase console, Admin SDK) is unaffected by these rules.
// To restart the site, republish the previous ruleset (Firebase console ->
// Firestore -> Rules -> history, or firestore.rules in the repo).
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
`;

// Where the pre-seal rules are parked inside the database itself, so the
// exact text that was live is recoverable without the export ZIP.
// Where the pre-seal rules are kept. /config has no client rule at all (it is
// server-only), unlike /settings, which any visitor may read.
const SAVED_RULES_DOC = ['config', 'archivedFirestoreRules'];

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

// Firestore value -> plain JSON. Firestore-only types become
// { __type: '<kind>', ... } so they survive JSON and can be rebuilt.
export function serializeValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') {
    return Number.isFinite(v) ? v : { __type: 'number', value: String(v) };
  }
  if (typeof v === 'bigint') return { __type: 'bigint', value: v.toString() };
  if (typeof v !== 'object') return v; // string, boolean

  if (v instanceof Timestamp) {
    let iso = null;
    try { iso = v.toDate().toISOString(); } catch { /* out-of-range date */ }
    return { __type: 'timestamp', value: iso, seconds: v.seconds, nanoseconds: v.nanoseconds };
  }
  if (v instanceof Date) {
    return { __type: 'timestamp', value: Number.isNaN(v.getTime()) ? null : v.toISOString() };
  }
  if (v instanceof GeoPoint) {
    return { __type: 'geopoint', latitude: v.latitude, longitude: v.longitude };
  }
  if (v instanceof DocumentReference) return { __type: 'ref', path: v.path };
  if (v instanceof Uint8Array) { // Buffer is a Uint8Array
    return { __type: 'bytes', base64: Buffer.from(v).toString('base64') };
  }
  if (Array.isArray(v)) return v.map(serializeValue);
  if (typeof v.toArray === 'function' && v.constructor?.name === 'VectorValue') {
    return { __type: 'vector', value: v.toArray() };
  }
  const out = {};
  for (const k of Object.keys(v)) out[k] = serializeValue(v[k]);
  return out;
}

// Collection IDs can't contain a slash and the __name__ style is reserved.
export function isValidCollectionId(name) {
  return typeof name === 'string'
    && name.length > 0
    && name.length <= 1500
    && !name.includes('/')
    && name !== '.' && name !== '..'
    && !/^__.*__$/.test(name);
}

export function isSealedRules(content) {
  return typeof content === 'string' && content.includes(SEAL_MARKER);
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// ---------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------

async function countQuery(q) {
  const snap = await q.count().get();
  return snap.data().count;
}

// Number of documents in a collection group that are NOT root-level. A root
// collection that happens to share the name is exported (and counted) as a
// root collection, so it is excluded here to avoid double counting.
async function countGroup(db, name, rootNames) {
  const all = await countQuery(db.collectionGroup(name));
  if (!rootNames.has(name)) return all;
  const root = await countQuery(db.collection(name));
  return all - root;
}

export async function countOne(db, { kind, name }) {
  if (!isValidCollectionId(name)) throw badRequest('Invalid collection name');
  if (kind === 'group') {
    const rootNames = new Set((await db.listCollections()).map((c) => c.id));
    return { kind, name, count: await countGroup(db, name, rootNames) };
  }
  if (kind === 'collection') return { kind, name, count: await countQuery(db.collection(name)) };
  throw badRequest('kind must be "collection" or "group"');
}

// Inventory of what exists right now: every root collection with its size,
// plus the always-exported subcollection groups.
export async function buildManifest(db) {
  const rootIds = (await db.listCollections()).map((c) => c.id).sort();
  const rootNames = new Set(rootIds);
  const collections = await mapLimit(rootIds, 8, async (name) => ({
    name, count: await countQuery(db.collection(name)),
  }));
  const knownSubcollections = await mapLimit(KNOWN_SUBCOLLECTIONS, 4, async (name) => ({
    name, count: await countGroup(db, name, rootNames),
  }));
  return { generatedAt: new Date().toISOString(), collections, knownSubcollections };
}

// ---------------------------------------------------------------------------
// Paged export
// ---------------------------------------------------------------------------

function badRequest(message) {
  const e = new Error(message);
  e.statusCode = 400;
  return e;
}

// One page of a root collection (kind 'collection') or of every subcollection
// with a given name (kind 'group'), ordered by document ID / path.
//
//   after     cursor from the previous page's `next` (doc ID for a collection,
//             full document path for a group); omit for the first page
//   discover  also list each returned document's subcollection names
//
// Returns { docs: [{ path, data }], next, subcollections }. `next` is null
// when the collection is exhausted.
export async function exportPage(db, { kind, name, after, discover, limit, byteBudget, timeBudgetMs }) {
  if (!isValidCollectionId(name)) throw badRequest('Invalid collection name');
  if (kind !== 'collection' && kind !== 'group') throw badRequest('kind must be "collection" or "group"');
  const pageLimit = Math.min(Math.max(1, Number(limit) || MAX_PAGE_DOCS), MAX_PAGE_DOCS);
  const budget = Math.max(1, Number(byteBudget) || PAGE_BYTE_BUDGET);
  const maxMs = Number.isFinite(timeBudgetMs) ? timeBudgetMs : PAGE_TIME_BUDGET_MS;

  let q = (kind === 'group' ? db.collectionGroup(name) : db.collection(name))
    .orderBy(FieldPath.documentId());
  if (after) {
    if (kind === 'group') {
      // A group cursor must be a full document path (even number of segments).
      const segs = String(after).split('/');
      if (segs.length < 2 || segs.length % 2 !== 0 || segs.some((s) => !s)) throw badRequest('Invalid cursor');
      q = q.startAfter(db.doc(String(after)));
    } else {
      if (String(after).includes('/')) throw badRequest('Invalid cursor');
      q = q.startAfter(String(after));
    }
  }
  const started = Date.now();
  const docs = [];
  const refs = [];
  let bytes = 0;
  let seen = 0;
  let cursor = null;
  let truncated = false;
  // Streamed rather than fetched in one go. A collection of very large
  // documents (cached leaderboards are close to Firestore's 1 MB cap) would
  // otherwise pull hundreds of MB into memory before the byte budget could
  // apply. Leaving the loop early cancels the rest of the query.
  for await (const d of q.limit(pageLimit).stream()) {
    const isRootLevel = d.ref.parent.parent === null;
    if (kind === 'group' && isRootLevel) {
      // Root collection of the same name — exported separately. Still advance
      // the cursor past it so paging makes progress.
      seen++;
      cursor = d.ref.path;
      continue;
    }
    const row = { path: d.ref.path, data: serializeValue(d.data()) };
    const size = Buffer.byteLength(JSON.stringify(row));
    // Always return at least one document, so a single oversized document
    // or a slow read can never stall the export.
    if (docs.length > 0 && (bytes + size > budget || Date.now() - started > maxMs)) {
      truncated = true;
      break;
    }
    seen++;
    docs.push(row);
    refs.push(d.ref);
    bytes += size;
    cursor = kind === 'group' ? d.ref.path : d.id;
  }

  let subcollections = [];
  if (discover && refs.length) {
    const found = new Set();
    await mapLimit(refs, DISCOVERY_CONCURRENCY, async (ref) => {
      const subs = await ref.listCollections();
      for (const s of subs) found.add(s.id);
    });
    subcollections = [...found].sort();
  }

  const exhausted = !truncated && seen < pageLimit;
  return { docs, next: exhausted ? null : cursor, subcollections };
}

// ---------------------------------------------------------------------------
// Firebase Auth users (sign-in records live outside Firestore)
// ---------------------------------------------------------------------------

export async function exportAuthUsers(admin, pageToken) {
  const r = await admin.auth().listUsers(1000, pageToken || undefined);
  const users = r.users.map((u) => ({
    uid: u.uid,
    email: u.email || null,
    emailVerified: !!u.emailVerified,
    displayName: u.displayName || null,
    disabled: !!u.disabled,
    providers: (u.providerData || []).map((p) => ({
      providerId: p.providerId, uid: p.uid || null, email: p.email || null,
    })),
    creationTime: u.metadata?.creationTime || null,
    lastSignInTime: u.metadata?.lastSignInTime || null,
    lastRefreshTime: u.metadata?.lastRefreshTime || null,
    customClaims: u.customClaims || null,
    // Deliberately omitted: passwordHash, passwordSalt, MFA enrolment secrets.
  }));
  return { users, next: r.pageToken || null };
}

// ---------------------------------------------------------------------------
// Firestore security rules: read, seal, unseal
// ---------------------------------------------------------------------------

export async function readFirestoreRules(admin) {
  const rs = await admin.securityRules().getFirestoreRuleset();
  const files = (rs.source || []).map((f) => ({ name: f.name, content: f.content }));
  return {
    name: rs.name,
    createTime: rs.createTime || null,
    files,
    sealed: files.some((f) => isSealedRules(f.content)),
  };
}

// Replace the live rules with deny-all. The rules that were live are first
// saved to /config/archivedFirestoreRules so they can be put back exactly.
export async function sealFirestoreRules(admin, db, actorId) {
  const before = await readFirestoreRules(admin);
  if (before.sealed) return { sealed: true, alreadySealed: true, ruleset: before.name };
  if (!before.files.length) throw new Error('Live ruleset has no source files; refusing to seal without a copy to restore from.');

  await db.collection(SAVED_RULES_DOC[0]).doc(SAVED_RULES_DOC[1]).set({
    rulesetName: before.name,
    createTime: before.createTime,
    files: before.files,
    savedAt: FieldValue.serverTimestamp(),
    savedBy: actorId,
  });
  const released = await admin.securityRules().releaseFirestoreRulesetFromSource(SEALED_RULES);
  await db.collection('adminLogs').add({
    action: 'archive_seal_rules',
    previousRuleset: before.name,
    newRuleset: released.name,
    adminId: actorId,
    timestamp: FieldValue.serverTimestamp(),
  });
  return { sealed: true, alreadySealed: false, previousRuleset: before.name, ruleset: released.name };
}

// Undo of sealFirestoreRules: republish the rules saved at seal time.
export async function unsealFirestoreRules(admin, db, actorId) {
  const current = await readFirestoreRules(admin);
  if (!current.sealed) return { sealed: false, alreadyOpen: true, ruleset: current.name };
  const saved = await db.collection(SAVED_RULES_DOC[0]).doc(SAVED_RULES_DOC[1]).get();
  const files = saved.exists ? (saved.data().files || []) : [];
  const main = files.find((f) => typeof f.content === 'string' && f.content.trim());
  if (!main) throw new Error('No saved rules found to restore. Republish from the Firebase console rules history or firestore.rules in the repo.');
  if (isSealedRules(main.content)) throw new Error('Saved rules are the sealed rules; nothing to restore.');
  const released = await admin.securityRules().releaseFirestoreRulesetFromSource(main.content);
  await db.collection('adminLogs').add({
    action: 'archive_unseal_rules',
    restoredFrom: saved.data().rulesetName || null,
    newRuleset: released.name,
    adminId: actorId,
    timestamp: FieldValue.serverTimestamp(),
  });
  return { sealed: false, alreadyOpen: false, ruleset: released.name };
}

// ---------------------------------------------------------------------------
// HTTP glue (called from api/admin.js after its auth + admin checks)
// ---------------------------------------------------------------------------

export function isArchiveRequest(req) {
  if (req.method === 'GET') return String(req.query?.type || '').startsWith('archive');
  if (req.method === 'POST') return String(req.body?.action || '').startsWith('archive');
  return false;
}

export async function handleArchiveRequest(req, res, { db, admin, userId, role }) {
  // The whole database leaves through here, so: superadmin only, never cached.
  res.setHeader('Cache-Control', 'no-store');
  if (role !== 'superadmin') {
    return res.status(403).json({ error: 'Only a superadmin can use the archive tools' });
  }
  try {
    if (req.method === 'GET') {
      const { type } = req.query;
      if (type === 'archiveManifest') {
        // One audit row per export run (the manifest is fetched once at the
        // start), written before counting so the count includes it.
        await db.collection('adminLogs').add({
          action: 'archive_export_started',
          adminId: userId,
          timestamp: FieldValue.serverTimestamp(),
        });
        return res.status(200).json(await buildManifest(db));
      }
      if (type === 'archiveCount') {
        return res.status(200).json(await countOne(db, { kind: req.query.kind, name: req.query.name }));
      }
      if (type === 'archivePage') {
        return res.status(200).json(await exportPage(db, {
          kind: req.query.kind,
          name: req.query.name,
          after: req.query.after || null,
          discover: req.query.discover === '1',
          limit: req.query.limit,
        }));
      }
      if (type === 'archiveAuthUsers') {
        return res.status(200).json(await exportAuthUsers(admin, req.query.pageToken || null));
      }
      if (type === 'archiveRules') {
        return res.status(200).json(await readFirestoreRules(admin));
      }
      return res.status(400).json({ error: 'Invalid type' });
    }

    const { action } = req.body || {};
    if (action === 'archiveSealRules') {
      // Typed confirmation is enforced server-side too, so a stray request
      // can't lock every client out of the database.
      if (req.body.confirm !== 'SEAL') return res.status(400).json({ error: 'Confirmation text must be SEAL' });
      return res.status(200).json(await sealFirestoreRules(admin, db, userId));
    }
    if (action === 'archiveUnsealRules') {
      if (req.body.confirm !== 'UNSEAL') return res.status(400).json({ error: 'Confirmation text must be UNSEAL' });
      return res.status(200).json(await unsealFirestoreRules(admin, db, userId));
    }
    return res.status(400).json({ error: 'Invalid action' });
  } catch (e) {
    console.error('Archive error:', e);
    return res.status(e.statusCode || 500).json({ error: e.message });
  }
}
