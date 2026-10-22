// Bulletins on disk: data/bulletins/YYYY-MM-DD.json holds the editor state and
// every saved final. Finals can also be written to the Obsidian vault as .md.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isIso, readJson, writeJson, writeFileAtomic } from './util.mjs';

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** A vault filename: no path separators, no characters iCloud or Obsidian dislike. */
export function safeFilename(name) {
  const cleaned = String(name || '')
    .replace(/[\/\\]/g, '-')
    .replace(/:/g, ' -')
    .replace(/[<>"|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.startsWith('.')) throw new HttpError(400, 'invalid filename');
  return cleaned.endsWith('.md') ? cleaned : cleaned + '.md';
}

export function createStore({ dataDir, vaultDir }) {
  const dir = path.join(dataDir, 'bulletins');
  const file = date => {
    if (!isIso(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
    return path.join(dir, `${date}.json`);
  };

  async function list() {
    let names = [];
    try { names = await fs.readdir(dir); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const out = [];
    for (const n of names.filter(n => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse()) {
      const b = await readJson(path.join(dir, n), null);
      if (!b) continue;
      out.push({
        date: b.date,
        status: b.status,
        updatedAt: b.updatedAt,
        principal: b.state?.principal || '',
        weekDesc: b.state?.weekDesc || '',
        finals: (b.finals || []).map(f => ({ savedAt: f.savedAt, filename: f.filename, vaultPath: f.vaultPath || null }))
      });
    }
    return out;
  }

  async function get(date) {
    const b = await readJson(file(date), null);
    if (!b) throw new HttpError(404, 'no bulletin for ' + date);
    return b;
  }

  async function put(date, state) {
    if (!state || typeof state !== 'object') throw new HttpError(400, 'state required');
    const f = file(date);
    const now = new Date().toISOString();
    const prev = await readJson(f, null);
    const b = prev || { date, status: 'draft', createdAt: now, finals: [] };
    b.state = state;
    b.updatedAt = now;
    await writeJson(f, b);
    return { date, status: b.status, updatedAt: now };
  }

  async function saveFinal(date, { md, html, filename, state, exportToVault, overwrite }) {
    if (typeof md !== 'string' || !md.trim()) throw new HttpError(400, 'md required');
    const name = safeFilename(filename);
    let vaultPath = null;
    if (exportToVault) {
      if (!vaultDir) throw new HttpError(400, 'vaultDir is not set in config.json');
      try { await fs.access(vaultDir); } catch { throw new HttpError(400, 'vault folder not found: ' + vaultDir); }
      vaultPath = path.join(vaultDir, name);
      let exists = false;
      try { await fs.access(vaultPath); exists = true; } catch { /* free */ }
      if (exists && !overwrite) throw new HttpError(409, 'file already exists in the vault', { vaultPath });
    }
    const f = file(date);
    const now = new Date().toISOString();
    const b = (await readJson(f, null)) || { date, createdAt: now, finals: [] };
    if (state) b.state = state;
    b.status = 'final';
    b.updatedAt = now;
    b.finals = b.finals || [];
    b.finals.push({ savedAt: now, filename: name, vaultPath, md, html: html || '' });
    // The vault file is written before the record so a failed write is not logged as saved.
    if (vaultPath) await writeFileAtomic(vaultPath, md);
    await writeJson(f, b);
    return { date, status: 'final', savedAt: now, filename: name, vaultPath, finals: b.finals.length };
  }

  async function remove(date) {
    const f = file(date);
    try { await fs.unlink(f); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    await fs.rm(path.join(dir, date), { recursive: true, force: true });
    return { date, deleted: true };
  }

  return { list, get, put, saveFinal, remove, imagesDir: date => path.join(dir, date, 'images') };
}
