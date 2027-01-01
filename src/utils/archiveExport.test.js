import { describe, test, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  exportEverything, flattenForCsv, csvCell, toCsv, collectionToCsv,
  buildUsersReport, buildLeaguesReport, buildLeaderboardsReport,
  safeFileName, sha256Hex, buildReadme,
} from './archiveExport';
import { createArchiveZip, docsToJsonLines } from './archiveZip';
import { runArchiveExport } from './archiveRun';

const ts = (iso) => ({ __type: 'timestamp', value: iso, seconds: 0, nanoseconds: 0 });

// In-memory stand-in for the paged API. `store` maps "kind:name" -> docs;
// pages are 2 docs so paging is always exercised.
function fakeApi(store, { subs = {}, known = [], pageSize = 2, hooks = {} } = {}) {
  const calls = { page: 0, count: 0 };
  const list = (kind, name) => store[`${kind}:${name}`] || [];
  return {
    calls,
    manifest: async () => ({
      generatedAt: '2027-01-01T00:00:00.000Z',
      collections: Object.keys(store).filter((k) => k.startsWith('collection:'))
        .map((k) => ({ name: k.slice(11), count: hooks.manifestCount?.(k.slice(11)) ?? store[k].length })),
      knownSubcollections: known.map((name) => ({ name, count: list('group', name).length })),
    }),
    count: async ({ kind, name }) => { calls.count++; return { count: list(kind, name).length }; },
    page: async ({ kind, name, after }) => {
      calls.page++;
      if (hooks.page) { const r = await hooks.page({ kind, name, after, n: calls.page }); if (r) return r; }
      const all = list(kind, name);
      const start = after ? all.findIndex((d) => d.path === after) + 1 : 0;
      const docs = all.slice(start, start + pageSize);
      const more = start + pageSize < all.length;
      return {
        docs,
        next: more ? docs[docs.length - 1].path : null,
        subcollections: subs[`${kind}:${name}`] || [],
      };
    },
  };
}
const mk = (prefix, n) => Array.from({ length: n }, (_, i) => ({ path: `${prefix}/d${i}`, data: { i } }));

describe('exportEverything', () => {
  test('walks root collections, known groups, and groups discovered along the way', async () => {
    const store = {
      'collection:users': mk('users', 5),
      'collection:leagues': mk('leagues', 3),
      'group:members': mk('leagues/a/members', 4),
      'group:surprise': mk('leagues/a/surprise', 1),
      'group:deeper': mk('leagues/a/surprise/x/deeper', 2),
    };
    const api = fakeApi(store, {
      known: ['members'],
      subs: { 'collection:leagues': ['members', 'surprise'], 'group:surprise': ['deeper'] },
    });
    const got = {};
    const { reconciliation } = await exportEverything(api, {
      onItem: ({ kind, name, docs }) => { got[`${kind}:${name}`] = docs.length; },
    });
    expect(got).toEqual({
      'collection:users': 5, 'collection:leagues': 3,
      'group:members': 4, 'group:surprise': 1, 'group:deeper': 2,
    });
    expect(reconciliation.every((r) => r.ok && r.duplicates === 0)).toBe(true);
    // Discovered groups had no up-front count, so they are counted afterwards.
    expect(reconciliation.find((r) => r.name === 'surprise')).toMatchObject({ countBefore: null, countAfter: 1, exported: 1 });
  });

  test('a count that moved during the export is rechecked and accepted if it now matches', async () => {
    // Manifest said 4, but a signup landed: 5 exist and 5 are exported.
    const api = fakeApi({ 'collection:users': mk('users', 5) }, { hooks: { manifestCount: () => 4 } });
    const { reconciliation } = await exportEverything(api);
    expect(reconciliation[0]).toMatchObject({ countBefore: 4, exported: 5, countAfter: 5, ok: true });
  });

  test('a document added behind the cursor mid-export is caught, even though the old count still matches', async () => {
    // 3 existed at the start and 3 were exported, but a 4th landed at a spot
    // the paging had already passed. Only the count taken afterwards shows it.
    const store = { 'collection:users': mk('users', 3) };
    const api = fakeApi(store);
    api.count = async () => ({ count: 4 });
    const { reconciliation } = await exportEverything(api);
    expect(reconciliation[0]).toMatchObject({
      countBefore: 3, exported: 3, countAfter: 4, changedDuringExport: true, ok: false,
    });
  });

  test('a genuine shortfall is flagged, not hidden', async () => {
    const store = { 'collection:users': mk('users', 5) };
    const api = fakeApi(store, {
      // The server "loses" the tail: it returns 2 docs and claims it is done.
      hooks: { page: async ({ after }) => (after ? null : { docs: store['collection:users'].slice(0, 2), next: null, subcollections: [] }) },
    });
    const { reconciliation } = await exportEverything(api);
    expect(reconciliation[0]).toMatchObject({ countBefore: 5, exported: 2, countAfter: 5, ok: false });
  });

  test('a repeated document is dropped and reported as a duplicate', async () => {
    const docs = mk('users', 3);
    const api = fakeApi({ 'collection:users': docs }, {
      hooks: { page: async ({ after }) => (after ? { docs: [docs[1], docs[2]], next: null, subcollections: [] } : { docs: [docs[0], docs[1]], next: docs[1].path, subcollections: [] }) },
    });
    const seen = [];
    const { reconciliation } = await exportEverything(api, { onItem: ({ docs: d }) => seen.push(...d.map((x) => x.path)) });
    expect(seen).toEqual(['users/d0', 'users/d1', 'users/d2']);
    expect(reconciliation[0]).toMatchObject({ exported: 3, duplicates: 1, ok: false });
  });

  test('a cursor that does not advance stops the run instead of looping forever', async () => {
    const api = fakeApi({ 'collection:users': mk('users', 3) }, {
      hooks: { page: async () => ({ docs: [{ path: 'users/d0', data: {} }], next: 'users/d0', subcollections: [] }) },
    });
    await expect(exportEverything(api)).rejects.toThrow(/stalled/);
  });

  test('after a failed page it asks for smaller pages, loses nothing, then grows back', async () => {
    const all = mk('users', 1200);
    const asked = [];
    let failNext = true;
    const api = {
      manifest: async () => ({ generatedAt: 'x', collections: [{ name: 'users', count: all.length }], knownSubcollections: [] }),
      count: async () => ({ count: all.length }),
      page: async ({ after, limit }) => {
        asked.push(limit ?? 'default');
        // The first full-size page is "too heavy" and fails, like a timeout.
        if (failNext) { failNext = false; throw new Error('504'); }
        const size = limit || 400;
        const start = after ? all.findIndex((d) => d.path === after) + 1 : 0;
        const docs = all.slice(start, start + size);
        return { docs, next: start + size < all.length ? docs[docs.length - 1].path : null, subcollections: [] };
      },
    };
    const paths = [];
    const { reconciliation } = await exportEverything(api, {
      sleep: async () => {},
      onItem: ({ docs }) => paths.push(...docs.map((d) => d.path)),
    });
    expect(asked.slice(0, 2)).toEqual(['default', 100]);
    // Three clean pages at 100, three at 200, then back to the server default.
    expect(asked).toEqual(['default', 100, 100, 100, 200, 200, 200, 'default']);
    expect(paths).toEqual(all.map((d) => d.path));
    expect(reconciliation[0]).toMatchObject({ exported: 1200, duplicates: 0, ok: true });
  });

  test('a page that keeps failing stops the run with the real error, at the smallest page size', async () => {
    const asked = [];
    const api = {
      manifest: async () => ({ generatedAt: 'x', collections: [{ name: 'users', count: 3 }], knownSubcollections: [] }),
      count: async () => ({ count: 3 }),
      page: async ({ limit }) => { asked.push(limit ?? 'default'); throw new Error('permission denied'); },
    };
    await expect(exportEverything(api, { sleep: async () => {} })).rejects.toThrow('permission denied');
    expect(asked).toEqual(['default', 100, 25, 6, 1, 1, 1, 1]);
  });

  test('a flaky page is retried rather than failing the whole export', async () => {
    let failures = 2;
    const api = fakeApi({ 'collection:users': mk('users', 3) }, {
      hooks: { page: async () => { if (failures-- > 0) throw new Error('network blip'); return null; } },
    });
    const { reconciliation } = await exportEverything(api);
    expect(reconciliation[0]).toMatchObject({ exported: 3, ok: true });
  });
});

describe('CSV', () => {
  test('cells that a spreadsheet would run as a formula are neutralised', () => {
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe('"\'=HYPERLINK(""http://evil"",""x"")"');
    expect(csvCell('+1 555 0100')).toBe("'+1 555 0100");
    expect(csvCell('-cmd')).toBe("'-cmd");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('\tTabbed')).toBe('"\'\tTabbed"');
  });

  test('text that a semicolon-separated spreadsheet would split into a formula stays in one cell', () => {
    // In locales where ; separates cells, an unquoted "x;=cmd" becomes two
    // cells and the second one runs.
    expect(csvCell('x;=cmd|A!Z')).toBe('"x;=cmd|A!Z"');
    expect(csvCell('a\t=1+1')).toBe('"a\t=1+1"');
  });

  test('real numbers and ordinary text are left alone', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(0)).toBe('0');
    expect(csvCell(false)).toBe('false');
    expect(csvCell('Ann')).toBe('Ann');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });

  test('commas, quotes and line breaks are quoted', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  test('toCsv writes a BOM, a header and CRLF rows', () => {
    const csv = toCsv(['a', 'b'], [{ a: 1, b: 'x' }, { a: 2 }]);
    expect(csv).toBe('\uFEFFa,b\r\n1,x\r\n2,\r\n');
  });

  test('flattenForCsv dots nested maps, keeps arrays and deep maps as JSON, reads tagged values', () => {
    const flat = flattenForCsv({
      name: 'Ann',
      createdAt: ts('2026-06-11T19:00:00.000Z'),
      consent: { rulesVersion: '1.0', timestamp: ts('2026-06-01T00:00:00.000Z') },
      leagues: ['a', 'b'],
      empty: [],
      bracket: { r32: { m1: 'ARG', m2: 'FRA' } },
      link: { __type: 'ref', path: 'users/u1' },
      nothing: null,
    });
    expect(flat).toEqual({
      name: 'Ann',
      createdAt: '2026-06-11T19:00:00.000Z',
      'consent.rulesVersion': '1.0',
      'consent.timestamp': '2026-06-01T00:00:00.000Z',
      leagues: '["a","b"]',
      empty: '',
      'bracket.r32': '{"m1":"ARG","m2":"FRA"}',
      link: 'users/u1',
      nothing: '',
    });
  });

  test('tagged values nested inside JSON cells are readable, not wrapped', () => {
    const flat = flattenForCsv({ history: [{ at: ts('2026-07-01T00:00:00.000Z'), by: 'x' }] });
    expect(flat.history).toBe('[{"at":"2026-07-01T00:00:00.000Z","by":"x"}]');
  });

  test('collectionToCsv unions columns across documents and keeps identity columns', () => {
    const csv = collectionToCsv([
      { path: 'users/u1', data: { name: 'Ann', _id: 'shadow' } },
      { path: 'users/u2', data: { name: 'Bob', role: 'admin' } },
    ]);
    const lines = csv.replace('\uFEFF', '').trim().split('\r\n');
    expect(lines[0]).toBe('_path,_id,name,field:_id,role');
    expect(lines[1]).toBe('users/u1,u1,Ann,shadow,');
    expect(lines[2]).toBe('users/u2,u2,Bob,,admin');
  });

  test('an empty collection still produces a valid sheet', () => {
    expect(collectionToCsv([])).toBe('\uFEFF_path,_id\r\n');
  });
});

describe('reports', () => {
  const users = [
    { path: 'users/u1', data: { displayName: 'Ann', email: 'ann@example.com', role: 'superadmin', createdAt: ts('2026-05-02T00:00:00.000Z'), leagues: ['global-simple', 'lg1'], contestConsent: { rulesVersion: '1.0', timestamp: ts('2026-05-02T00:00:01.000Z') } } },
    { path: 'users/u2', data: { displayName: '=Bob', email: 'bob@example.com', createdAt: ts('2026-05-01T00:00:00.000Z'), leagues: ['gone'], prizeIneligible: true } },
  ];
  const leagues = [
    { path: 'leagues/global-simple', data: { name: 'Global League Simple', visibility: 'public', predictionMode: 'simple', createdBy: 'system', members: ['u1', 'u2'], memberCount: 99 } },
    { path: 'leagues/lg1', data: { name: 'Friends', visibility: 'private', predictionMode: 'simple', createdBy: 'u1', members: ['u1'], houseRules: { content: 'Loser buys\ndinner' } } },
  ];
  const rows = (csv) => csv.replace('\uFEFF', '').trim().split('\r\n');

  test('users report resolves league names, sorts by signup, guards formula names', () => {
    const r = rows(buildUsersReport(users, leagues));
    expect(r[0].startsWith('userId,displayName,email,role,createdAt')).toBe(true);
    expect(r[1]).toContain("u2,'=Bob,bob@example.com,user,2026-05-01T00:00:00.000Z");
    expect(r[1]).toContain(',1,gone,');          // unknown league falls back to its id
    expect(r[1]).toContain(',yes,');             // prizeIneligible
    expect(r[2]).toContain('u1,Ann,ann@example.com,superadmin');
    expect(r[2]).toContain(',2,Global League Simple | Friends,');
    expect(r[2]).toContain('1.0,2026-05-02T00:00:01.000Z');
  });

  test('leagues report trusts the members array over the drifting counter', () => {
    const csv = buildLeaguesReport(leagues, users);
    expect(csv).toContain('lg1,Friends,private,simple,1,u1,Ann,');
    expect(csv).toContain('global-simple,Global League Simple,public,simple,2,system,system,');
    expect(csv).toContain('"Loser buys\ndinner"');
  });

  test('leaderboard report keeps the served order as the rank and joins emails', () => {
    const boards = [{
      leagueId: 'lg1',
      leaderboard: [
        { userId: 'u2', displayName: '=Bob', totalScore: 120, totalAccuracy: 61, hasSubmitted: true, isComplete: true, submittedAt: 1781204400000, winner: 'ARG', runnerUp: 'FRA' },
        { userId: 'u1', displayName: 'Ann', totalScore: 120, totalAccuracy: 70, hasSubmitted: true, isComplete: false, submittedAt: null, winner: null },
      ],
    }];
    const r = rows(buildLeaderboardsReport(boards, leagues, users));
    expect(r[1]).toBe("lg1,Friends,private,1,'=Bob,u2,bob@example.com,120,61,yes,yes,2026-06-11T19:00:00.000Z,ARG,FRA,");
    expect(r[2]).toBe('lg1,Friends,private,2,Ann,u1,ann@example.com,120,70,yes,no,,,,');
  });
});

describe('files and integrity', () => {
  test('safeFileName keeps names boring', () => {
    expect(safeFileName('users')).toBe('users');
    expect(safeFileName('a b/c')).toBe('a_b_c');
    expect(safeFileName('..hidden')).toBe('_hidden');
    expect(safeFileName('')).toBe('_');
  });

  test('sha256Hex matches a known digest', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc')))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  test('docsToJsonLines is valid JSON with one document per line', () => {
    const docs = [{ path: 'a/1', data: { x: 1 } }, { path: 'a/2', data: { y: 'two\nlines' } }];
    const body = docsToJsonLines(docs);
    expect(JSON.parse(body)).toEqual(docs);
    expect(body.split('\n')).toHaveLength(5); // [ , doc, doc, ] , trailing newline
    expect(JSON.parse(docsToJsonLines([]))).toEqual([]);
  });

  test('zip round-trips content and records a correct checksum per file', async () => {
    const zip = await createArchiveZip();
    await zip.add('raw/users.json', '[{"a":1}]');
    await zip.add('README.txt', 'héllo wörld');
    await expect(zip.add('README.txt', 'again')).rejects.toThrow(/Duplicate/);
    const parts = await zip.finish();
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    const out = unzipSync(bytes);
    expect(Object.keys(out).sort()).toEqual(['README.txt', 'raw/users.json']);
    expect(strFromU8(out['README.txt'])).toBe('héllo wörld');
    for (const f of zip.files) {
      expect(await sha256Hex(out[f.name])).toBe(f.sha256);
      expect(out[f.name].length).toBe(f.bytes);
    }
  });

  test('README states the completeness result plainly', () => {
    const ok = buildReadme({ generatedAt: 'now', exportedBy: 'me', reconciliation: [{ exported: 3, ok: true }] });
    expect(ok).toContain('every collection reconciled');
    const bad = buildReadme({ generatedAt: 'now', reconciliation: [{ exported: 3, ok: false }], notes: ['users short'] });
    expect(bad).toContain('1 collection(s) did NOT reconcile');
    expect(bad).toContain('- users short');
  });
});

describe('runArchiveExport (whole pipeline, in memory)', () => {
  const store = {
    'collection:users': [
      { path: 'users/u1', data: { displayName: 'Ann', email: 'ann@example.com', leagues: ['lg1'] } },
      { path: 'users/u2', data: { displayName: 'Bob', email: 'bob@example.com', leagues: ['lg1'] } },
      { path: 'users/u3', data: { displayName: 'Cy', email: 'cy@example.com', leagues: [] } },
    ],
    'collection:leagues': [
      { path: 'leagues/lg1', data: { name: 'Friends', visibility: 'private', predictionMode: 'simple', members: ['u1', 'u2'] } },
      { path: 'leagues/old', data: { name: 'Classic one', predictionMode: 'classic', members: [] } },
      { path: 'leagues/broken', data: { name: 'Broken', predictionMode: 'simple', members: [] } },
    ],
    'collection:a b': [{ path: 'a b/x', data: {} }],
    'collection:a_b': [{ path: 'a_b/y', data: {} }],
    'group:scores': [{ path: 'simplePredictions/u1__lg1/scores/lg1', data: { totalScore: 10 } }],
  };
  const build = (over = {}) => ({
    ...fakeApi(store, { known: ['scores'] }),
    authUsers: async (token) => (token ? { users: [{ uid: 'u2' }], next: null } : { users: [{ uid: 'u1' }], next: 'p2' }),
    rules: async () => ({ name: 'rs1', createTime: 't', sealed: false, files: [{ name: 'firestore.rules', content: 'rules_version = "2";' }] }),
    leaderboard: async (id) => {
      if (id === 'broken') throw new Error('boom');
      return { leaderboard: [{ userId: 'u1', displayName: 'Ann', totalScore: 10, hasSubmitted: true }] };
    },
    ...over,
  });
  // Text for reading; the raw bytes are kept for checksums because decoding
  // drops the CSV byte-order mark.
  let rawBytes = {};
  const open = async (result) => {
    rawBytes = unzipSync(new Uint8Array(await new Blob(result.parts).arrayBuffer()));
    return Object.fromEntries(Object.entries(rawBytes).map(([k, v]) => [k, strFromU8(v)]));
  };

  test('produces every file, a truthful manifest, and checksums that verify', async () => {
    const result = await runArchiveExport(build(), { exportedBy: 'ann@example.com' });
    const files = await open(result);
    expect(Object.keys(files).sort()).toEqual([
      'MANIFEST.json', 'README.txt',
      'csv/a_b-2.csv', 'csv/a_b.csv', 'csv/leagues.csv', 'csv/subcollections/scores.csv', 'csv/users.csv',
      'firestore-rules-live.txt',
      'raw/a_b-2.json', 'raw/a_b.json', 'raw/auth-users.json', 'raw/leagues.json',
      'raw/subcollections/scores.json', 'raw/users.json',
      'reports/final-leaderboards.csv', 'reports/leagues.csv', 'reports/users.csv',
    ]);
    const manifest = JSON.parse(files['MANIFEST.json']);
    expect(manifest).toMatchObject({
      documents: 9, collections: 5, allReconciled: true, authUsers: 2, leaderboards: 1,
      exportedBy: 'ann@example.com', rules: { name: 'rs1', sealed: false },
    });
    expect(result.fileName).toMatch(/^goaloracle-archive-\d{4}-\d{2}-\d{2}\.zip$/);
    // Every file but the manifest itself is listed with a checksum that verifies.
    expect(manifest.files.map((f) => f.name).sort()).toEqual(Object.keys(files).filter((n) => n !== 'MANIFEST.json').sort());
    for (const f of manifest.files) {
      expect(await sha256Hex(rawBytes[f.name]), f.name).toBe(f.sha256);
      expect(rawBytes[f.name].length).toBe(f.bytes);
    }
    expect(JSON.parse(files['raw/users.json'])).toEqual(store['collection:users']);
    expect(JSON.parse(files['raw/auth-users.json']).map((u) => u.uid)).toEqual(['u1', 'u2']);
    expect(files['firestore-rules-live.txt']).toBe('rules_version = "2";');
    // CSVs carry the byte-order mark Excel needs to read UTF-8.
    expect([...rawBytes['reports/users.csv'].slice(0, 3)]).toEqual([0xEF, 0xBB, 0xBF]);
    // Classic league is skipped for boards; the failing one is reported, not fatal.
    expect(files['reports/final-leaderboards.csv']).toContain('lg1,Friends,private,1,Ann,u1,ann@example.com,10');
    expect(manifest.notes).toHaveLength(1);
    expect(manifest.notes[0]).toMatch(/Broken.*NOT exported: boom/);
    expect(files['README.txt']).toContain('NOT exported: boom');
  });

  test('losing the sign-in records or rules is reported loudly but does not sink the export', async () => {
    const result = await runArchiveExport(build({
      authUsers: async () => { throw new Error('auth down'); },
      rules: async () => { throw new Error('permission denied'); },
    }), { sleep: async () => {} });
    const files = await open(result);
    expect(files['raw/auth-users.json']).toBeUndefined();
    expect(files['firestore-rules-live.txt']).toBeUndefined();
    const manifest = JSON.parse(files['MANIFEST.json']);
    expect(manifest.authUsers).toBeNull();
    expect(manifest.rules).toBeNull();
    expect(manifest.notes.join('\n')).toMatch(/Sign-in records.*NOT exported: auth down/);
    expect(manifest.notes.join('\n')).toMatch(/security rules were NOT exported: permission denied/);
    expect(JSON.parse(files['raw/users.json'])).toHaveLength(3); // the data itself is intact
  });

  test('a blip on the sign-in records or rules is retried, not reported as missing', async () => {
    let authFails = 1;
    let rulesFails = 2;
    const base = build();
    const result = await runArchiveExport({
      ...base,
      authUsers: async (t) => { if (authFails-- > 0) throw new Error('blip'); return base.authUsers(t); },
      rules: async () => { if (rulesFails-- > 0) throw new Error('blip'); return base.rules(); },
    }, { sleep: async () => {} });
    const files = await open(result);
    const manifest = JSON.parse(files['MANIFEST.json']);
    expect(manifest.authUsers).toBe(2);
    expect(manifest.rules).toMatchObject({ name: 'rs1' });
    expect(manifest.notes.join('\n')).not.toMatch(/blip/);
  });

  test('an unreadable date in a leaderboard row is kept as it came, not a crash', async () => {
    const odd = { seconds: 1780000000, nanoseconds: 0 };
    const result = await runArchiveExport(build({
      leaderboard: async () => ({ leaderboard: [
        { userId: 'u1', displayName: 'Ann', totalScore: 10, hasSubmitted: true, submittedAt: odd },
        { userId: 'u2', displayName: 'Bob', totalScore: 8, hasSubmitted: true, submittedAt: 1780000000000 },
      ] }),
    }));
    const files = await open(result);
    expect(files['reports/final-leaderboards.csv']).toContain('2026-05-28T');
    expect(files['reports/final-leaderboards.csv']).toContain('seconds');
    expect(JSON.parse(files['MANIFEST.json']).notes.join('\n')).not.toMatch(/could NOT be built/);
  });

  test('a report that cannot be built is noted and the rest of the archive still arrives', async () => {
    // The leaderboard endpoint answers with something that is not a list.
    const result = await runArchiveExport(build({
      leaderboard: async () => ({ leaderboard: { unexpected: 'shape' } }),
    }));
    const files = await open(result);
    const manifest = JSON.parse(files['MANIFEST.json']);
    expect(files['reports/final-leaderboards.csv']).toBeUndefined();
    expect(manifest.notes.join('\n')).toMatch(/reports\/final-leaderboards\.csv could NOT be built/);
    expect(files['README.txt']).toContain('could NOT be built');
    // Everything else is intact, including the other two reports.
    expect(files['reports/users.csv']).toContain('ann@example.com');
    expect(files['reports/leagues.csv']).toContain('Friends');
    expect(JSON.parse(files['raw/users.json'])).toHaveLength(3);
  });

  test('an archive taken after sealing says where the real rules are', async () => {
    const result = await runArchiveExport(build({
      rules: async () => ({ name: 'rs2', sealed: true, files: [{ name: 'firestore.rules', content: '// GOALORACLE-ARCHIVE-SEAL' }] }),
    }));
    const manifest = JSON.parse((await open(result))['MANIFEST.json']);
    expect(manifest.rules.sealed).toBe(true);
    expect(manifest.notes.join('\n')).toMatch(/already sealed/);
  });

  test('a collection that does not reconcile fails the headline and is named', async () => {
    const api = build({});
    const realPage = api.page;
    api.page = async (p) => (p.name === 'users' ? { docs: store['collection:users'].slice(0, 1), next: null, subcollections: [] } : realPage(p));
    const manifest = JSON.parse((await open(await runArchiveExport(api)))['MANIFEST.json']);
    expect(manifest.allReconciled).toBe(false);
    expect(manifest.notes.join('\n')).toMatch(/Collection "users" did not reconcile: server counted 3 before and 3 after, 1 exported/);
  });
});
