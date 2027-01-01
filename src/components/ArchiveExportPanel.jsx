import React, { useEffect, useRef, useState } from 'react';
import { Download, Lock, Unlock, CheckCircle, AlertTriangle, RefreshCw } from 'lucide-react';
import { adminArchiveApi } from '../utils/db';
import { runArchiveExport } from '../utils/archiveRun';

// Admin -> Archive (superadmin only; the server re-checks).
// Step 1 downloads everything as one ZIP. Step 2 seals the database so no
// browser can read or write it. Both exist for the site switch-off.

// Shown only if the automatic seal is refused, so the operator can paste the
// rules into the Firebase console by hand. Mirrors SEALED_RULES on the server.
const MANUAL_SEAL_RULES = `rules_version = '2';
// GOALORACLE-ARCHIVE-SEAL
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}`;

function progressText(p) {
  if (!p) return 'Starting…';
  if (p.phase === 'export') {
    const of = p.expected != null ? ` of ${p.expected.toLocaleString()}` : '';
    return `Copying ${p.name}: ${p.fetched.toLocaleString()}${of}`;
  }
  if (p.phase === 'auth') return 'Copying sign-in records…';
  if (p.phase === 'rules') return 'Copying security rules…';
  if (p.phase === 'leaderboards') return `Saving final leaderboards: ${p.done} of ${p.total}`;
  if (p.phase === 'reports') return 'Writing spreadsheet reports…';
  if (p.phase === 'zip') return 'Packing the ZIP…';
  return 'Working…';
}

const card = {
  background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 14,
  padding: '1.1rem 1.2rem', marginBottom: '1.25rem',
};

export default function ArchiveExportPanel({ adminEmail }) {
  const [run, setRun] = useState({ state: 'idle' }); // idle | running | done | error
  const [progress, setProgress] = useState(null);
  const [download, setDownload] = useState(null);    // { url, fileName }
  const [rules, setRules] = useState({ state: 'loading' });
  const [haveArchive, setHaveArchive] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [seal, setSeal] = useState({ state: 'idle' }); // idle | working | error
  const urlRef = useRef(null);

  const loadRules = async () => {
    setRules({ state: 'loading' });
    try {
      const r = await adminArchiveApi.rules();
      setRules({ state: 'ok', sealed: !!r.sealed, name: r.name });
    } catch (e) {
      setRules({ state: 'error', error: e.message });
    }
  };
  useEffect(() => { loadRules(); }, []);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const triggerDownload = (url, fileName) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const startExport = async () => {
    setRun({ state: 'running' });
    setProgress(null);
    try {
      const result = await runArchiveExport(adminArchiveApi, {
        exportedBy: adminEmail || null,
        onProgress: setProgress,
      });
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob(result.parts, { type: 'application/zip' }));
      urlRef.current = url;
      setDownload({ url, fileName: result.fileName });
      setRun({ state: 'done', manifest: result.manifest });
      triggerDownload(url, result.fileName);
    } catch (e) {
      setRun({ state: 'error', error: e.message });
    }
  };

  const doSeal = async (unseal) => {
    setSeal({ state: 'working' });
    try {
      if (unseal) await adminArchiveApi.unsealRules();
      else await adminArchiveApi.sealRules();
      setConfirmText('');
      setSeal({ state: 'idle' });
      await loadRules();
    } catch (e) {
      setSeal({ state: 'error', error: e.message });
    }
  };

  const m = run.manifest;
  const archiveInHand = run.state === 'done' || haveArchive;
  const sealed = rules.state === 'ok' && rules.sealed;
  const wanted = sealed ? 'UNSEAL' : 'SEAL';

  return (
    <div className="admin-panel">
      <div className="admin-panel-head">
        <div>
          <h2>Archive</h2>
          <p className="admin-panel-desc">
            Take a complete copy of GoalOracle's data, then lock the database. Do step 1 before step 2.
          </p>
        </div>
      </div>

      {/* ── Step 1: download ── */}
      <div style={card}>
        <h3 className="admin-section-title" style={{ marginTop: 0 }}>1. Download everything</h3>
        <p className="form-hint" style={{ marginTop: 0 }}>
          Builds one ZIP with every record in the database: readable spreadsheets (users, leagues,
          final leaderboards), a spreadsheet per collection, and a complete raw copy that could rebuild
          the database. No player data is changed or deleted. It contains names and email addresses,
          so store it somewhere private. Stay on this tab until it finishes.
        </p>

        {run.state !== 'running' && (
          <button type="button" className="btn btn-primary" style={{ marginTop: '0.6rem' }} onClick={startExport}>
            <Download size={14} /> {run.state === 'done' ? 'Run the export again' : 'Download archive'}
          </button>
        )}
        {run.state === 'running' && (
          <div className="admin-empty" style={{ textAlign: 'left' }}>
            <RefreshCw size={12} /> {progressText(progress)}
            <div className="form-hint">Keep this tab open. Large databases can take a few minutes.</div>
          </div>
        )}
        {run.state === 'error' && (
          <p className="form-hint" style={{ color: '#E5484D' }}>
            <AlertTriangle size={12} /> Export stopped: {run.error}. No player data was changed. You can run it again.
          </p>
        )}

        {run.state === 'done' && m && (
          <div style={{ marginTop: '0.9rem' }}>
            <p className="form-hint" style={{ color: m.allReconciled ? 'var(--success, #00c853)' : '#E5484D' }}>
              {m.allReconciled ? <CheckCircle size={12} /> : <AlertTriangle size={12} />}{' '}
              {m.documents.toLocaleString()} records across {m.collections} collections
              {m.authUsers != null ? `, ${m.authUsers.toLocaleString()} sign-in records` : ''}
              {`, ${m.leaderboards} leaderboards. `}
              {m.allReconciled
                ? 'Every collection matches the server count.'
                : 'Some collections did not match the server count, usually because something was written while the export ran. Run the export again before relying on this file.'}
            </p>
            {download && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => triggerDownload(download.url, download.fileName)}>
                <Download size={12} /> Save {download.fileName} again
              </button>
            )}
            {m.notes.length > 0 && (
              <ul className="form-hint" style={{ color: '#E5484D' }}>
                {m.notes.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            )}
            <details style={{ marginTop: '0.6rem' }}>
              <summary className="form-hint" style={{ cursor: 'pointer' }}>Completeness check, collection by collection</summary>
              <table className="admin-outreach-runs-table">
                <thead><tr><th>Collection</th><th>Server count</th><th>Exported</th><th></th></tr></thead>
                <tbody>
                  {m.reconciliation.map((r) => (
                    <tr key={`${r.kind}:${r.name}`}>
                      <td>{r.kind === 'group' ? `(nested) ${r.name}` : r.name}</td>
                      <td>{(r.countAfter ?? r.countBefore ?? 0).toLocaleString()}</td>
                      <td>{r.exported.toLocaleString()}</td>
                      <td>{r.ok ? 'OK' : 'MISMATCH'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        )}
      </div>

      {/* ── Step 2: seal ── */}
      <div style={card}>
        <h3 className="admin-section-title" style={{ marginTop: 0 }}>
          2. Seal the database{' '}
          {rules.state === 'ok' && (
            <span className={`rde-status ${sealed ? 'on' : 'off'}`}>{sealed ? 'SEALED' : 'OPEN'}</span>
          )}
        </h3>
        <p className="form-hint" style={{ marginTop: 0 }}>
          Replaces the database security rules with "deny everything", so no browser, including one with
          an old login, can read or write any data. The live site stops working for visitors the moment
          you do this, and this admin page will not open again once you leave or reload it. You keep
          full access through the Firebase console. The current rules are saved first. To undo, use the
          button here before leaving, or later the console (Firestore Database → Rules → history).
        </p>

        {rules.state === 'loading' && <div className="admin-empty">Checking current rules…</div>}
        {rules.state === 'error' && (
          <p className="form-hint" style={{ color: '#E5484D' }}>
            <AlertTriangle size={12} /> Couldn't read the current rules: {rules.error}
          </p>
        )}

        {!sealed && run.state !== 'done' && (
          <label className="form-hint" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input type="checkbox" checked={haveArchive} onChange={(e) => setHaveArchive(e.target.checked)} />
            I already downloaded the archive in an earlier visit and checked that it opens
          </label>
        )}

        {(sealed || archiveInHand) && (
          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.6rem' }}>
            <input
              className="form-input"
              style={{ maxWidth: 220 }}
              placeholder={`Type ${wanted} to confirm`}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              aria-label={`Type ${wanted} to confirm`}
            />
            <button
              type="button"
              className={sealed ? 'btn btn-secondary' : 'btn btn-danger'}
              disabled={confirmText !== wanted || seal.state === 'working'}
              onClick={() => doSeal(sealed)}
            >
              {sealed ? <Unlock size={14} /> : <Lock size={14} />}{' '}
              {seal.state === 'working' ? 'Working…' : (sealed ? 'Undo the seal' : 'Seal database')}
            </button>
          </div>
        )}

        {seal.state === 'error' && (
          <div style={{ marginTop: '0.8rem' }}>
            <p className="form-hint" style={{ color: '#E5484D' }}>
              <AlertTriangle size={12} /> That didn't work: {seal.error}
            </p>
            {!sealed && (
              <>
                <p className="form-hint">
                  You can do it by hand instead: Firebase console → Firestore Database → Rules → replace
                  everything with the text below → Publish. (The console keeps the old version under
                  the rules history, so it can be restored later.)
                </p>
                <pre style={{ fontSize: '0.72rem', overflowX: 'auto', padding: '0.7rem', background: 'var(--bg-elev)', borderRadius: 8 }}>{MANUAL_SEAL_RULES}</pre>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
