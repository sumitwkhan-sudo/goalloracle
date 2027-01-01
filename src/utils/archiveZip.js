// Builds the archive ZIP in memory, one file at a time, recording a SHA-256
// checksum for each file as it goes. fflate is loaded on demand so it adds
// nothing to the normal app bundle.

import { sha256Hex } from './archiveExport';

export async function createArchiveZip() {
  const { Zip, ZipDeflate, strToU8 } = await import('fflate');
  const chunks = [];
  const files = [];
  const names = new Set();
  let failed = null;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });

  const zip = new Zip((err, chunk, final) => {
    if (err) failed = err;
    if (chunk) chunks.push(chunk);
    if (final) resolveDone();
  });

  return {
    // Add one text file. Returns its { name, bytes, sha256 } manifest entry.
    async add(name, content) {
      if (names.has(name)) throw new Error(`Duplicate file in archive: ${name}`);
      names.add(name);
      const bytes = strToU8(content);
      const entry = { name, bytes: bytes.length, sha256: await sha256Hex(bytes) };
      const file = new ZipDeflate(name, { level: 6 });
      zip.add(file);
      file.push(bytes, true);
      if (failed) throw failed;
      files.push(entry);
      return entry;
    },
    files,
    // Close the ZIP and return its parts (pass straight to `new Blob(parts)`).
    async finish() {
      zip.end();
      await done;
      if (failed) throw failed;
      return chunks;
    },
  };
}

// Raw collection file: a valid JSON array with one document per line, so it
// loads with JSON.parse and is still greppable / diffable line by line.
export function docsToJsonLines(docs) {
  if (!docs.length) return '[]\n';
  return `[\n${docs.map((d) => JSON.stringify(d)).join(',\n')}\n]\n`;
}
