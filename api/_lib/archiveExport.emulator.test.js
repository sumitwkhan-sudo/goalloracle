/**
 * End-to-end test of the archive export against the real Firestore engine
 * (the local emulator), driving the server module through the same
 * orchestration the Admin screen uses.
 *
 * Skipped in the normal `npm test` run. To run it:
 *
 *   firebase emulators:exec --project demo-archive --only firestore,auth \
 *     "npx vitest run api/_lib/archiveExport.emulator.test.js"
 *
 * The point is to prove the claims a mock can't: paging by document ID reads
 * every document exactly once, collection-group cursors work, subcollections
 * (including ones nobody listed, and known-name ones under deleted parents)
 * are found, and the server counts reconcile with what was exported.
 */

import { describe, test, expect, beforeAll } from 'vitest';
import admin from 'firebase-admin';
import { Timestamp, GeoPoint } from 'firebase-admin/firestore';
import {
  buildManifest, exportPage, countOne, exportAuthUsers, serializeValue,
} from './archiveExport.js';
import { exportEverything, collectionToCsv, sha256Hex } from '../../src/utils/archiveExport.js';
import { runArchiveExport } from '../../src/utils/archiveRun.js';
import { unzipSync, strFromU8 } from 'fflate';
import { writeFileSync } from 'node:fs';

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT = 'demo-archive';

// Every response crosses HTTP as JSON in production; do the same here so a
// value that doesn't survive JSON is caught.
const overHttp = (v) => JSON.parse(JSON.stringify(v));

describe.skipIf(!RUN)('archive export against the Firestore emulator', () => {
  let app;
  let db;
  let seeded = 0;

  const put = async (path, data) => { await db.doc(path).set(data); seeded++; };

  beforeAll(async () => {
    app = admin.apps.find((a) => a.name === 'archive-test')
      || admin.initializeApp({ projectId: PROJECT }, 'archive-test');
    db = app.firestore();
    await fetch(
      `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: 'DELETE' },
    );

    const N = 130; // > 2 pages at the test page size of 50
    const batchWrites = [];
    for (let i = 0; i < N; i++) {
      const uid = `u${String(i).padStart(3, '0')}`;
      batchWrites.push(put(`users/${uid}`, {
        id: uid, displayName: `Player ${i}`, email: `p${i}@example.com`,
        createdAt: Timestamp.fromMillis(1780000000000 + i * 1000),
        leagues: ['global-simple'], contestConsent: { rulesVersion: '1.0', timestamp: Timestamp.now() },
      }));
      batchWrites.push(put(`leagues/global-simple/members/${uid}`, { userId: uid, totalScore: i }));
      batchWrites.push(put(`simplePredictions/${uid}__global-simple`, {
        userId: uid, leagueId: 'global-simple', bracket: { r32_01: 'ARG', r32_02: 'FRA' },
      }));
      batchWrites.push(put(`simplePredictions/${uid}__global-simple/scores/global-simple`, {
        userId: uid, leagueId: 'global-simple', totalScore: i, totalAccuracy: 50,
      }));
    }
    await Promise.all(batchWrites);

    await put('leagues/global-simple', { name: 'Global League Simple', visibility: 'public', members: [] });
    await put('leagues/lg1', { name: 'Friends', visibility: 'private', members: ['u000', 'u001', 'u002'] });
    await put('leagues/lg2', { name: '=cmd|calc', visibility: 'public', members: ['u003'] });
    for (const uid of ['u000', 'u001', 'u002']) await put(`leagues/lg1/members/${uid}`, { userId: uid });
    await put('leagues/lg1/private/auth', { passcodeHash: 'x' });
    // A subcollection name that appears nowhere in the code's known list.
    await put('leagues/lg2/secretStuff/x1', { note: 'only discovery finds this' });
    // A subcollection of a subcollection.
    await put('leagues/lg1/private/auth/deep/d1', { level: 3 });
    // A child whose parent document does not exist ("phantom" parent).
    await put('simplePredictions/ghost__lg1/scores/lg1', { userId: 'ghost', totalScore: 7 });
    // A ROOT collection that shares its name with a subcollection.
    await put('members/root-a', { kind: 'root' });
    await put('members/root-b', { kind: 'root' });
    // Every Firestore-only type.
    await put('typesTest/t1', {
      when: Timestamp.fromMillis(1781204400000),
      where: new GeoPoint(40.7, -74.0),
      link: db.doc('users/u000'),
      blob: Buffer.from('hello'),
      notANumber: NaN,
      nested: { list: [Timestamp.fromMillis(0), { deep: new GeoPoint(1, 2) }], empty: {}, nothing: null },
    });
    // Documents big enough to force the byte budget to cut pages short.
    for (let i = 0; i < 6; i++) await put(`bigDocs/b${i}`, { blob: 'x'.repeat(200_000), i });
  }, 120_000);

  const api = () => ({
    manifest: async () => overHttp(await buildManifest(db)),
    page: async (p) => overHttp(await exportPage(db, { ...p, limit: 50 })),
    count: async (p) => overHttp(await countOne(db, p)),
  });

  test('full walk exports every document exactly once and reconciles', async () => {
    const items = new Map();
    const { reconciliation } = await exportEverything(api(), {
      onItem: ({ kind, name, docs }) => { items.set(`${kind}:${name}`, docs); },
    });

    // Completeness control: every collection's exported count matches the
    // server-side count, with no duplicates.
    for (const r of reconciliation) {
      expect(r, `${r.kind}:${r.name}`).toMatchObject({ ok: true, duplicates: 0 });
      expect(r.exported).toBe(r.countBefore ?? r.countAfter);
    }

    const allPaths = [...items.values()].flat().map((d) => d.path);
    expect(new Set(allPaths).size).toBe(allPaths.length); // nothing exported twice
    expect(allPaths.length).toBe(seeded);                 // nothing missed

    // Root collections came from discovery, not a hardcoded list.
    expect([...items.keys()].filter((k) => k.startsWith('collection:')).sort()).toEqual([
      'collection:bigDocs', 'collection:leagues', 'collection:members',
      'collection:simplePredictions', 'collection:typesTest', 'collection:users',
    ]);
    expect(items.get('collection:users')).toHaveLength(130);

    // Subcollection nobody listed, found by per-document discovery.
    expect(items.get('group:secretStuff').map((d) => d.path)).toEqual(['leagues/lg2/secretStuff/x1']);
    // Subcollection of a subcollection, found while walking the 'private' group.
    expect(items.get('group:deep').map((d) => d.path)).toEqual(['leagues/lg1/private/auth/deep/d1']);
    // Child of a parent document that no longer exists.
    expect(items.get('group:scores').map((d) => d.path)).toContain('simplePredictions/ghost__lg1/scores/lg1');
    expect(items.get('group:scores')).toHaveLength(131);

    // Name collision: the group holds only nested docs, the root collection
    // holds only root docs, and neither is double counted.
    const memberGroup = items.get('group:members').map((d) => d.path);
    expect(memberGroup).toHaveLength(133);
    expect(memberGroup.every((p) => p.split('/').length === 4)).toBe(true);
    expect(items.get('collection:members').map((d) => d.path).sort()).toEqual(['members/root-a', 'members/root-b']);
  }, 120_000);

  test('the production pipeline turns the database into a ZIP whose checksums verify', async () => {
    const result = await runArchiveExport({
      ...api(),
      authUsers: async () => ({ users: [], next: null }),
      // The rules API has no emulator; production failure here must not sink the run.
      rules: async () => { throw new Error('rules API unavailable in emulator'); },
      leaderboard: async (leagueId) => ({ leaderboard: [{ userId: 'u000', displayName: 'Player 0', totalScore: 9, hasSubmitted: true }], leagueId }),
    }, { exportedBy: 'tester@example.com' });

    const zipBytes = new Uint8Array(await new Blob(result.parts).arrayBuffer());
    if (process.env.ARCHIVE_TEST_OUT) writeFileSync(process.env.ARCHIVE_TEST_OUT, zipBytes);
    const files = unzipSync(zipBytes);
    const manifest = JSON.parse(strFromU8(files['MANIFEST.json']));

    expect(manifest.allReconciled).toBe(true);
    expect(manifest.documents).toBe(seeded);
    expect(manifest.leaderboards).toBe(3);
    expect(manifest.notes).toEqual([expect.stringMatching(/security rules were NOT exported/)]);
    for (const f of manifest.files) expect(await sha256Hex(files[f.name]), f.name).toBe(f.sha256);

    // The raw copy really is the database: same documents, same order by ID.
    const users = JSON.parse(strFromU8(files['raw/users.json']));
    expect(users).toHaveLength(130);
    expect(users[0]).toMatchObject({ path: 'users/u000', data: { email: 'p0@example.com', createdAt: { __type: 'timestamp' } } });
    expect(users.map((u) => u.path)).toEqual([...users.map((u) => u.path)].sort());
    const scores = JSON.parse(strFromU8(files['raw/subcollections/scores.json']));
    expect(scores.map((d) => d.path)).toContain('simplePredictions/ghost__lg1/scores/lg1');

    // Reports: one row per user, and the league whose name is a formula is defused.
    const usersReport = strFromU8(files['reports/users.csv']).trim().split('\r\n');
    expect(usersReport).toHaveLength(131);
    expect(usersReport[1]).toContain('u000,Player 0,p0@example.com,user,2026-');
    expect(strFromU8(files['reports/leagues.csv'])).toContain("lg2,'=cmd|calc,public");
  }, 120_000);

  test('Firestore-only types survive as tagged values', async () => {
    const { docs } = overHttp(await exportPage(db, { kind: 'collection', name: 'typesTest' }));
    const d = docs[0].data;
    expect(d.when).toEqual({
      __type: 'timestamp', value: '2026-06-11T19:00:00.000Z', seconds: 1781204400, nanoseconds: 0,
    });
    expect(d.where).toEqual({ __type: 'geopoint', latitude: 40.7, longitude: -74 });
    expect(d.link).toEqual({ __type: 'ref', path: 'users/u000' });
    expect(d.blob).toEqual({ __type: 'bytes', base64: Buffer.from('hello').toString('base64') });
    expect(d.notANumber).toEqual({ __type: 'number', value: 'NaN' });
    expect(d.nested.list[0].__type).toBe('timestamp');
    expect(d.nested.list[1].deep.__type).toBe('geopoint');
    expect(d.nested.empty).toEqual({});
    expect(d.nested.nothing).toBeNull();
    // ...and read cleanly in the spreadsheet view.
    const csv = collectionToCsv(docs);
    expect(csv).toContain('2026-06-11T19:00:00.000Z');
    expect(csv).toContain('users/u000');
  });

  test('byte budget cuts a page short without losing or repeating documents', async () => {
    const got = [];
    let after = null;
    let pages = 0;
    do {
      const res = await exportPage(db, { kind: 'collection', name: 'bigDocs', after, byteBudget: 450_000 });
      expect(res.docs.length).toBeGreaterThan(0); // always makes progress
      expect(res.docs.length).toBeLessThanOrEqual(2);
      got.push(...res.docs.map((d) => d.path));
      after = res.next;
      pages++;
    } while (after);
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(got).toEqual(['bigDocs/b0', 'bigDocs/b1', 'bigDocs/b2', 'bigDocs/b3', 'bigDocs/b4', 'bigDocs/b5']);
  });

  test('a budget smaller than one document still returns that document', async () => {
    const res = await exportPage(db, { kind: 'collection', name: 'bigDocs', byteBudget: 10 });
    expect(res.docs).toHaveLength(1);
    expect(res.next).toBe('b0');
  });

  test('a requested page size is honoured, and an exact-size last page still ends cleanly', async () => {
    const got = [];
    let after = null;
    let pages = 0;
    do {
      const res = await exportPage(db, { kind: 'collection', name: 'bigDocs', after, limit: 3 });
      expect(res.docs.length).toBeLessThanOrEqual(3);
      got.push(...res.docs.map((d) => d.path));
      after = res.next;
      pages++;
    } while (after);
    // 6 docs at 3 per page: two full pages, then an empty page that says "done".
    expect(pages).toBe(3);
    expect(got).toEqual(['bigDocs/b0', 'bigDocs/b1', 'bigDocs/b2', 'bigDocs/b3', 'bigDocs/b4', 'bigDocs/b5']);
  });

  test('a page that runs out of time stops early but never returns nothing', async () => {
    const got = [];
    let after = null;
    do {
      // An already-expired time budget: every page must still carry one doc.
      const res = await exportPage(db, { kind: 'collection', name: 'bigDocs', after, timeBudgetMs: -1 });
      expect(res.docs).toHaveLength(1);
      got.push(...res.docs.map((d) => d.path));
      after = res.next;
    } while (after);
    expect(got).toEqual(['bigDocs/b0', 'bigDocs/b1', 'bigDocs/b2', 'bigDocs/b3', 'bigDocs/b4', 'bigDocs/b5']);
  });

  test('bad names and cursors are rejected, not run', async () => {
    await expect(exportPage(db, { kind: 'collection', name: 'a/b' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(exportPage(db, { kind: 'collection', name: '__x__' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(exportPage(db, { kind: 'nope', name: 'users' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(exportPage(db, { kind: 'group', name: 'members', after: 'leagues/lg1/members' }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(exportPage(db, { kind: 'collection', name: 'users', after: 'x/y' }))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(countOne(db, { kind: 'group', name: '' })).rejects.toMatchObject({ statusCode: 400 });
  });

  test('an empty or missing collection exports as zero documents', async () => {
    const res = await exportPage(db, { kind: 'collection', name: 'doesNotExist', discover: true });
    expect(res).toEqual({ docs: [], next: null, subcollections: [] });
    expect((await countOne(db, { kind: 'group', name: 'doesNotExist' })).count).toBe(0);
  });

  test.skipIf(!process.env.FIREBASE_AUTH_EMULATOR_HOST)('auth users export omits credentials', async () => {
    const auth = app.auth();
    const existing = await auth.listUsers(1000);
    if (existing.users.length) await auth.deleteUsers(existing.users.map((u) => u.uid));
    await auth.createUser({ uid: 'a1', email: 'a1@example.com', password: 'correct-horse-battery', displayName: 'A One' });
    await auth.createUser({ uid: 'a2', email: 'a2@example.com' });

    const out = overHttp(await exportAuthUsers({ auth: () => auth }, null));
    expect(out.next).toBeNull();
    expect(out.users.map((u) => u.uid).sort()).toEqual(['a1', 'a2']);
    const a1 = out.users.find((u) => u.uid === 'a1');
    expect(a1).toMatchObject({ email: 'a1@example.com', displayName: 'A One', disabled: false });
    expect(JSON.stringify(out)).not.toMatch(/passwordHash|passwordSalt|correct-horse/);
  });

  test('serializeValue is a no-op on plain JSON', () => {
    const plain = { a: 1, b: 'x', c: [true, null, { d: 2.5 }] };
    expect(serializeValue(plain)).toEqual(plain);
  });
});
