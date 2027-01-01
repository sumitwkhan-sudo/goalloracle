import { describe, test, expect } from 'vitest';
import { Timestamp, GeoPoint } from 'firebase-admin/firestore';
import {
  serializeValue, isValidCollectionId, isSealedRules, SEALED_RULES, SEAL_MARKER,
  isArchiveRequest, handleArchiveRequest, sealFirestoreRules, unsealFirestoreRules,
} from './archiveExport.js';

// Query paths are covered against the real engine in
// archiveExport.emulator.test.js; this file covers the pure helpers and the
// access / confirmation gates, which need no database.

function mockRes() {
  return {
    statusCode: null, body: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

// Minimal stand-ins for the Admin SDK pieces the seal uses.
function fakeRules(initial) {
  const state = { live: initial, releases: [] };
  return {
    state,
    admin: {
      securityRules: () => ({
        getFirestoreRuleset: async () => ({ name: `rs${state.releases.length}`, createTime: 't', source: state.live ? [{ name: 'firestore.rules', content: state.live }] : [] }),
        releaseFirestoreRulesetFromSource: async (src) => { state.live = src; state.releases.push(src); return { name: `rs${state.releases.length}` }; },
      }),
    },
  };
}
function fakeDb() {
  const docs = new Map();
  const logs = [];
  return {
    docs, logs,
    collection: (c) => ({
      doc: (id) => ({
        set: async (data) => { docs.set(`${c}/${id}`, data); },
        get: async () => ({ exists: docs.has(`${c}/${id}`), data: () => docs.get(`${c}/${id}`) }),
      }),
      add: async (row) => { logs.push({ collection: c, ...row }); },
    }),
  };
}
const OPEN_RULES = "rules_version = '2';\nservice cloud.firestore { match /databases/{d}/documents { match /users/{u} { allow read: if true; } } }";

describe('serializeValue', () => {
  test('tags Firestore-only types so they can be rebuilt', () => {
    expect(serializeValue(Timestamp.fromMillis(1781204400123))).toEqual({
      __type: 'timestamp', value: '2026-06-11T19:00:00.123Z', seconds: 1781204400, nanoseconds: 123000000,
    });
    expect(serializeValue(new GeoPoint(1.5, -2.5))).toEqual({ __type: 'geopoint', latitude: 1.5, longitude: -2.5 });
    expect(serializeValue(Buffer.from([1, 2, 3]))).toEqual({ __type: 'bytes', base64: 'AQID' });
    expect(serializeValue(new Date('2026-01-02T03:04:05.000Z'))).toEqual({ __type: 'timestamp', value: '2026-01-02T03:04:05.000Z' });
  });

  test('numbers JSON cannot carry are tagged instead of silently becoming null', () => {
    expect(serializeValue(NaN)).toEqual({ __type: 'number', value: 'NaN' });
    expect(serializeValue(Infinity)).toEqual({ __type: 'number', value: 'Infinity' });
    expect(serializeValue(-Infinity)).toEqual({ __type: 'number', value: '-Infinity' });
    expect(serializeValue(10n)).toEqual({ __type: 'bigint', value: '10' });
    expect(serializeValue(0)).toBe(0);
    expect(serializeValue(-1.5)).toBe(-1.5);
  });

  test('recurses through maps and arrays and leaves plain values alone', () => {
    const out = serializeValue({ a: [Timestamp.fromMillis(0), 'x', null], b: { c: undefined, d: false, e: '' } });
    expect(out.a[0].__type).toBe('timestamp');
    expect(out.a.slice(1)).toEqual(['x', null]);
    expect(out.b).toEqual({ c: null, d: false, e: '' });
    expect(JSON.parse(JSON.stringify(out))).toEqual(out); // survives HTTP
  });
});

describe('name and rules checks', () => {
  test('collection names', () => {
    for (const ok of ['users', 'simplePredictions', 'a b', 'x.y', 'çé']) expect(isValidCollectionId(ok)).toBe(true);
    for (const bad of ['', 'a/b', '/', '.', '..', '__reserved__', null, undefined, 5, {}]) expect(isValidCollectionId(bad)).toBe(false);
  });

  test('sealed rules deny everything and are recognisable', () => {
    expect(SEALED_RULES).toContain('match /{document=**}');
    expect(SEALED_RULES).toContain('allow read, write: if false;');
    expect(SEALED_RULES).not.toMatch(/if true|request\.auth/);
    expect(isSealedRules(SEALED_RULES)).toBe(true);
    expect(isSealedRules(OPEN_RULES)).toBe(false);
    expect(isSealedRules(undefined)).toBe(false);
    expect(SEAL_MARKER).toBe('GOALORACLE-ARCHIVE-SEAL');
  });

  test('routing: only archive types and actions are claimed', () => {
    expect(isArchiveRequest({ method: 'GET', query: { type: 'archivePage' } })).toBe(true);
    expect(isArchiveRequest({ method: 'GET', query: { type: 'users' } })).toBe(false);
    expect(isArchiveRequest({ method: 'GET', query: {} })).toBe(false);
    expect(isArchiveRequest({ method: 'POST', body: { action: 'archiveSealRules' } })).toBe(true);
    expect(isArchiveRequest({ method: 'POST', body: { action: 'deleteUser' } })).toBe(false);
    expect(isArchiveRequest({ method: 'POST' })).toBe(false);
    expect(isArchiveRequest({ method: 'DELETE', query: { type: 'archivePage' } })).toBe(false);
  });
});

describe('access gate', () => {
  const ctx = (role, extra = {}) => ({ db: fakeDb(), admin: fakeRules(OPEN_RULES).admin, userId: 'me', role, ...extra });

  test.each(['admin', 'user', null, undefined, 'SUPERADMIN'])('role %s is refused before anything runs', async (role) => {
    for (const req of [
      { method: 'GET', query: { type: 'archiveManifest' } },
      { method: 'GET', query: { type: 'archivePage', kind: 'collection', name: 'users' } },
      { method: 'GET', query: { type: 'archiveAuthUsers' } },
      { method: 'POST', body: { action: 'archiveSealRules', confirm: 'SEAL' } },
      { method: 'POST', body: { action: 'archiveUnsealRules', confirm: 'UNSEAL' } },
    ]) {
      const c = ctx(role);
      const res = mockRes();
      await handleArchiveRequest(req, res, c);
      expect(res.statusCode).toBe(403);
      expect(c.db.logs).toHaveLength(0);
      expect(c.db.docs.size).toBe(0);
    }
  });

  test('responses are never cacheable, even refusals', async () => {
    const res = mockRes();
    await handleArchiveRequest({ method: 'GET', query: { type: 'archiveRules' } }, res, ctx('admin'));
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  test('unknown archive types and actions are 400s', async () => {
    const a = mockRes();
    await handleArchiveRequest({ method: 'GET', query: { type: 'archiveNope' } }, a, ctx('superadmin'));
    expect(a.statusCode).toBe(400);
    const b = mockRes();
    await handleArchiveRequest({ method: 'POST', body: { action: 'archiveNope' } }, b, ctx('superadmin'));
    expect(b.statusCode).toBe(400);
  });

  test('a bad collection name comes back as 400, not 500', async () => {
    const res = mockRes();
    await handleArchiveRequest({ method: 'GET', query: { type: 'archivePage', kind: 'collection', name: 'a/b' } }, res, ctx('superadmin'));
    expect(res.statusCode).toBe(400);
  });
});

describe('seal and unseal', () => {
  test('sealing needs the typed confirmation', async () => {
    const rules = fakeRules(OPEN_RULES);
    const db = fakeDb();
    for (const confirm of [undefined, '', 'seal', 'SEAL ', 'UNSEAL', true]) {
      const res = mockRes();
      await handleArchiveRequest({ method: 'POST', body: { action: 'archiveSealRules', confirm } }, res, { db, admin: rules.admin, userId: 'me', role: 'superadmin' });
      expect(res.statusCode).toBe(400);
    }
    expect(rules.state.releases).toHaveLength(0);
    expect(rules.state.live).toBe(OPEN_RULES);
  });

  test('sealing saves the live rules first, then publishes deny-all, then logs it', async () => {
    const rules = fakeRules(OPEN_RULES);
    const db = fakeDb();
    const out = await sealFirestoreRules(rules.admin, db, 'me');
    expect(out).toMatchObject({ sealed: true, alreadySealed: false });
    expect(rules.state.live).toBe(SEALED_RULES);
    expect(db.docs.get('config/archivedFirestoreRules').files).toEqual([{ name: 'firestore.rules', content: OPEN_RULES }]);
    expect(db.docs.get('config/archivedFirestoreRules').savedBy).toBe('me');
    // Not in /settings, which any visitor can read.
    expect(db.docs.has('settings/archivedFirestoreRules')).toBe(false);
    expect(db.logs).toHaveLength(1);
    expect(db.logs[0]).toMatchObject({ collection: 'adminLogs', action: 'archive_seal_rules', adminId: 'me' });
  });

  test('sealing twice does not overwrite the saved rules with the sealed ones', async () => {
    const rules = fakeRules(OPEN_RULES);
    const db = fakeDb();
    await sealFirestoreRules(rules.admin, db, 'me');
    const again = await sealFirestoreRules(rules.admin, db, 'me');
    expect(again).toMatchObject({ sealed: true, alreadySealed: true });
    expect(rules.state.releases).toHaveLength(1);
    expect(db.docs.get('config/archivedFirestoreRules').files[0].content).toBe(OPEN_RULES);
  });

  test('refuses to seal when there would be nothing to restore from', async () => {
    const rules = fakeRules(null);
    await expect(sealFirestoreRules(rules.admin, fakeDb(), 'me')).rejects.toThrow(/refusing to seal/);
    expect(rules.state.releases).toHaveLength(0);
  });

  test('if saving the copy fails, the live rules are left untouched', async () => {
    const rules = fakeRules(OPEN_RULES);
    const db = fakeDb();
    db.collection = () => ({ doc: () => ({ set: async () => { throw new Error('write failed'); } }) });
    await expect(sealFirestoreRules(rules.admin, db, 'me')).rejects.toThrow('write failed');
    expect(rules.state.live).toBe(OPEN_RULES);
  });

  test('unseal puts back exactly what was live before', async () => {
    const rules = fakeRules(OPEN_RULES);
    const db = fakeDb();
    await sealFirestoreRules(rules.admin, db, 'me');
    const out = await unsealFirestoreRules(rules.admin, db, 'me');
    expect(out).toMatchObject({ sealed: false, alreadyOpen: false });
    expect(rules.state.live).toBe(OPEN_RULES);
    expect(db.logs.map((l) => l.action)).toEqual(['archive_seal_rules', 'archive_unseal_rules']);
  });

  test('unseal on an open database is a no-op; with no saved copy it explains what to do', async () => {
    const open = fakeRules(OPEN_RULES);
    expect(await unsealFirestoreRules(open.admin, fakeDb(), 'me')).toMatchObject({ alreadyOpen: true });
    expect(open.state.releases).toHaveLength(0);

    const sealedNoCopy = fakeRules(SEALED_RULES);
    await expect(unsealFirestoreRules(sealedNoCopy.admin, fakeDb(), 'me')).rejects.toThrow(/No saved rules/);
    expect(sealedNoCopy.state.live).toBe(SEALED_RULES);
  });

  test('a permission error from Google reaches the operator as a clear message', async () => {
    const admin = { securityRules: () => ({ getFirestoreRuleset: async () => { throw new Error('PERMISSION_DENIED: firebaserules.rulesets.get'); } }) };
    const res = mockRes();
    await handleArchiveRequest({ method: 'POST', body: { action: 'archiveSealRules', confirm: 'SEAL' } }, res, { db: fakeDb(), admin, userId: 'me', role: 'superadmin' });
    expect(res.statusCode).toBe(500);
    expect(res.body.error).toMatch(/PERMISSION_DENIED/);
  });
});
