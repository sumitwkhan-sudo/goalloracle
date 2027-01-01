// The whole archive run, start to finish: walk the database, add the sign-in
// records, the live security rules and the final leaderboards, write the
// reports, and return a finished ZIP with a manifest.
//
// Kept free of React and of the real network layer (the caller passes `api`)
// so the emulator test can run the exact production pipeline.

import {
  exportEverything, collectionToCsv, buildUsersReport, buildLeaguesReport,
  buildLeaderboardsReport, buildReadme, safeFileName, withRetry,
} from './archiveExport';
import { createArchiveZip, docsToJsonLines } from './archiveZip';

const idOf = (d) => d.path.split('/').pop();
// Let the browser repaint between files so the progress line keeps moving.
const breathe = () => new Promise((r) => setTimeout(r, 0));

async function mapLimit(items, limit, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  }));
}

// `sleep` is only passed by tests, to skip the real waits between retries.
export async function runArchiveExport(api, { exportedBy = null, onProgress = () => {}, sleep } = {}) {
  const zip = await createArchiveZip();
  const notes = [];
  let users = [];
  let leagues = [];

  // Two collections can't share a file even if their names clean up the same.
  const used = new Set();
  const uniqueBase = (kind, name) => {
    const base = safeFileName(name);
    let candidate = base;
    for (let n = 2; used.has(`${kind}/${candidate.toLowerCase()}`); n++) candidate = `${base}-${n}`;
    used.add(`${kind}/${candidate.toLowerCase()}`);
    return candidate;
  };

  // 1. Every Firestore document.
  const { generatedAt, reconciliation } = await exportEverything(api, {
    onProgress,
    sleep,
    onItem: async ({ kind, name, docs }) => {
      const base = uniqueBase(kind, name);
      const dir = kind === 'group' ? 'subcollections/' : '';
      await zip.add(`raw/${dir}${base}.json`, docsToJsonLines(docs));
      await zip.add(`csv/${dir}${base}.csv`, collectionToCsv(docs));
      if (kind === 'collection' && name === 'users') users = docs;
      if (kind === 'collection' && name === 'leagues') leagues = docs;
      await breathe();
    },
  });

  // 2. Sign-in records (they live in Firebase Auth, not in Firestore).
  let authUserCount = null;
  onProgress({ phase: 'auth' });
  try {
    const all = [];
    let token = null;
    const seenTokens = new Set();
    do {
      const pageToken = token;
      const res = await withRetry(() => api.authUsers(pageToken), 4, sleep);
      all.push(...(res.users || []));
      token = res.next || null;
      if (token && seenTokens.has(token)) throw new Error('sign-in record paging did not advance');
      if (token) seenTokens.add(token);
    } while (token);
    authUserCount = all.length;
    await zip.add('raw/auth-users.json', docsToJsonLines(all));
  } catch (e) {
    notes.push(`Sign-in records (Firebase Auth) were NOT exported: ${e.message}`);
  }

  // 3. The security rules that are live right now.
  let rulesInfo = null;
  onProgress({ phase: 'rules' });
  try {
    const rules = await withRetry(() => api.rules(), 4, sleep);
    rulesInfo = { name: rules.name, createTime: rules.createTime, sealed: !!rules.sealed };
    const body = (rules.files || [])
      .map((f) => ((rules.files.length > 1 ? `// ---- ${f.name} ----\n` : '') + f.content))
      .join('\n');
    await zip.add('firestore-rules-live.txt', body);
    if (rules.sealed) {
      notes.push('The database was already sealed when this archive was made, so firestore-rules-live.txt holds the deny-all rules. The rules to republish on restart are in raw/config.json (document config/archivedFirestoreRules) and in firestore.rules in the code repository.');
    }
  } catch (e) {
    notes.push(`Live security rules were NOT exported: ${e.message}. A copy is in firestore.rules in the code repository.`);
  }

  // 4. Final standings, asked of the same endpoint players saw, so the order
  //    (points, then the published tie-breaks) is the official one.
  const boards = [];
  const boardLeagues = leagues.filter((d) => d.data?.predictionMode !== 'classic');
  let boardsDone = 0;
  onProgress({ phase: 'leaderboards', done: 0, total: boardLeagues.length });
  await mapLimit(boardLeagues, 4, async (d) => {
    const leagueId = idOf(d);
    try {
      const res = await withRetry(() => api.leaderboard(leagueId), 3, sleep);
      boards.push({ leagueId, leaderboard: res?.leaderboard || [] });
    } catch (e) {
      notes.push(`Final leaderboard for league "${d.data?.name || leagueId}" (${leagueId}) was NOT exported: ${e.message}. Its scores are still in raw/subcollections/scores.json.`);
    }
    onProgress({ phase: 'leaderboards', done: ++boardsDone, total: boardLeagues.length });
  });

  // 5. Reports for humans.
  onProgress({ phase: 'reports' });
  // A report is a convenience view of data that is already in raw/. If one
  // cannot be built, say so and keep the archive rather than lose the run.
  const reports = [
    ['reports/users.csv', () => buildUsersReport(users, leagues)],
    ['reports/leagues.csv', () => buildLeaguesReport(leagues, users)],
    ['reports/final-leaderboards.csv', () => buildLeaderboardsReport(boards, leagues, users)],
  ];
  for (const [file, build] of reports) {
    try {
      await zip.add(file, build());
    } catch (e) {
      notes.push(`${file} could NOT be built: ${e.message}. The data it summarises is complete in raw/.`);
    }
  }

  const unreconciled = reconciliation.filter((r) => !r.ok);
  for (const r of unreconciled) {
    notes.push(`${r.kind === 'group' ? 'Subcollection' : 'Collection'} "${r.name}" did not reconcile: server counted ${r.countBefore ?? '?'} before and ${r.countAfter ?? '?'} after, ${r.exported} exported, ${r.duplicates} duplicate(s).`);
  }

  await zip.add('README.txt', buildReadme({ generatedAt, exportedBy, reconciliation, notes }));
  const manifest = {
    app: 'GoalOracle',
    startedAt: generatedAt,
    finishedAt: new Date().toISOString(),
    exportedBy,
    documents: reconciliation.reduce((n, r) => n + r.exported, 0),
    collections: reconciliation.length,
    allReconciled: unreconciled.length === 0,
    authUsers: authUserCount,
    leaderboards: boards.length,
    rules: rulesInfo,
    notes,
    reconciliation,
    // Checksums of every other file in this ZIP (this file can't list itself).
    files: [...zip.files],
  };
  await zip.add('MANIFEST.json', `${JSON.stringify(manifest, null, 2)}\n`);

  onProgress({ phase: 'zip' });
  const parts = await zip.finish();
  return {
    parts,
    manifest,
    fileName: `goaloracle-archive-${manifest.finishedAt.slice(0, 10)}.zip`,
  };
}
