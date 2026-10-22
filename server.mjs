// Parish Bulletin Builder server. Run: node server.mjs  (no npm install needed)
import http from 'node:http';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, isIso, todayIso } from './lib/util.mjs';
import { createOcaClient } from './lib/oca.mjs';
import { createCalendar } from './lib/calendar.mjs';
import { createEvents } from './lib/events.mjs';
import { createStore, HttpError } from './lib/store.mjs';
import { createImages } from './lib/images.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const DATA = process.env.BULLETIN_DATA_DIR || path.join(ROOT, 'data');
const PUBLIC = path.join(ROOT, 'public');

const oca = createOcaClient();
const calendar = createCalendar({ dataDir: DATA, oca, config });
const events = createEvents({ dataDir: DATA, config });
const VAULT = process.env.BULLETIN_VAULT_DIR || config.vaultDir;
const store = createStore({ dataDir: DATA, vaultDir: VAULT });
const images = createImages({ store });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon'
};

/* ------------------------------------------------------------- helpers */

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 5 * 1024 * 1024) throw new HttpError(413, 'request too large');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'invalid JSON'); }
}
/** Writes must come from this app's own page: JSON content type (which a
 *  cross-site form cannot send without a preflight) and a matching Origin. */
function guardWrite(req) {
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'writes must be application/json');
  }
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'cross-origin write refused');
}
function defaultWindow() {
  const t = todayIso();
  return { from: addDays(t, -config.calendar.backDays), to: addDays(t, config.calendar.aheadDays) };
}

/* -------------------------------------------------------------- routes */

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('GET', /^\/api\/config$/, () => ({
  parish: config.parish, calendar: config.calendar, window: defaultWindow(),
  vaultDir: VAULT, today: todayIso()
}));

route('GET', /^\/api\/calendar$/, ({ q }) => {
  const w = defaultWindow();
  return calendar.getRange(q.get('from') || w.from, q.get('to') || w.to);
});
route('GET', /^\/api\/calendar\/day\/(\d{4}-\d{2}-\d{2})$/, async ({ m }) => {
  const d = await calendar.getDay(m[1]);
  if (!d.cached) throw new HttpError(404, 'not cached: ' + m[1]);
  return d;
});
// The calendar's edits to one day's feasts and commemorations. Body:
// {feasts: [..] | null, commems: [{id, name, selected}] | null}; null resets to OCA.
route('PUT', /^\/api\/calendar\/day\/(\d{4}-\d{2}-\d{2})\/overrides$/, async ({ req, m }) =>
  calendar.setOverrides(m[1], await body(req)));
// Streams NDJSON progress lines, then one {"result": ...} line.
route('POST', /^\/api\/calendar\/refresh$/, async ({ req, res }) => {
  const b = await body(req);
  const w = defaultWindow();
  const from = b.from || w.from, to = b.to || w.to;
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  try {
    const result = await calendar.refresh(from, to, p => res.write(JSON.stringify(p) + '\n'));
    res.write(JSON.stringify({ result }) + '\n');
  } catch (err) {
    res.write(JSON.stringify({ error: err.message }) + '\n');
  }
  res.end();
  return undefined;
});

route('GET', /^\/api\/saints\/(\d+)$/, ({ m, q }) => calendar.saint(m[1], {
  lifeUrl: q.get('lifeUrl') || undefined, troparUrl: q.get('troparUrl') || undefined, refresh: q.get('refresh') === '1'
}));

route('GET', /^\/api\/events$/, ({ q }) => {
  const w = defaultWindow();
  return events.list(q.get('from') || w.from, q.get('to') || w.to);
});
route('POST', /^\/api\/events$/, async ({ req }) => events.create(await body(req)));
route('POST', /^\/api\/events\/generate$/, async ({ req }) => {
  const b = await body(req);
  const w = defaultWindow();
  return events.generate(b.from || w.from, b.to || w.to, calendar);
});
route('POST', /^\/api\/events\/cc$/, async ({ req }) => {
  const b = await body(req);
  return events.confCat(b.weekOf, b.mode);
});
route('PUT', /^\/api\/events\/([\w-]+)$/, async ({ req, m }) => events.update(m[1], await body(req)));
route('DELETE', /^\/api\/events\/([\w-]+)$/, ({ m }) => events.remove(m[1]));

route('GET', /^\/api\/bulletins$/, () => store.list());
route('GET', /^\/api\/bulletins\/(\d{4}-\d{2}-\d{2})$/, ({ m }) => store.get(m[1]));
route('PUT', /^\/api\/bulletins\/(\d{4}-\d{2}-\d{2})$/, async ({ req, m }) => store.put(m[1], (await body(req)).state));
route('POST', /^\/api\/bulletins\/(\d{4}-\d{2}-\d{2})\/final$/, async ({ req, m }) => store.saveFinal(m[1], await body(req)));
route('DELETE', /^\/api\/bulletins\/(\d{4}-\d{2}-\d{2})$/, ({ m }) => store.remove(m[1]));

route('GET', /^\/api\/images\/commons$/, ({ q }) => images.commonsSearch(q.get('q')));
route('POST', /^\/api\/images\/probe$/, async ({ req }) => images.probe((await body(req)).url));
route('POST', /^\/api\/images\/pick$/, async ({ req }) => images.pick(await body(req)));
route('GET', /^\/api\/images\/file$/, async ({ q, res }) => {
  const { buf, ext } = await images.file(q.get('date'), q.get('file'));
  const headers = { 'Content-Type': MIME['.' + ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
  const dl = q.get('download');
  if (dl) {
    const name = (dl === '1' ? q.get('file') : dl).replace(/[^\w .()-]/g, '').slice(0, 120) || 'icon';
    const full = name.toLowerCase().endsWith('.' + ext) ? name : `${name}.${ext}`;
    headers['Content-Disposition'] = `attachment; filename="${full}"`;
  }
  res.writeHead(200, headers);
  res.end(buf);
  return undefined;
});

/* ------------------------------------------------------------- static */

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const full = path.resolve(PUBLIC, rel);
  if (!full.startsWith(PUBLIC + path.sep)) { send(res, 403, { error: 'forbidden' }); return; }
  try {
    const data = await fs.readFile(full);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    send(res, 404, { error: 'not found' });
  }
}

/* -------------------------------------------------------------- server */

export function handler() {
  return async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        await serveStatic(req, res, url.pathname);
        return;
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.pattern.exec(url.pathname);
        if (!m) continue;
        if (req.method !== 'GET') guardWrite(req);
        const out = await r.handler({ req, res, m, q: url.searchParams });
        if (out !== undefined) send(res, 200, out);
        return;
      }
      throw new HttpError(404, 'no route ' + req.method + ' ' + url.pathname);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error(err);
      if (res.headersSent) { res.end(); return; }
      send(res, status, { error: err.message, ...(err.extra || {}) });
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || config.port);
  const host = process.env.HOST || config.host || '127.0.0.1';
  http.createServer(handler()).listen(port, host, () => {
    console.log(`Parish Bulletin Builder running at http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
    console.log(`Data folder: ${DATA}`);
  });
}

export { config, isIso };
