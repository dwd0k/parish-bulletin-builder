// Icon images: Wikimedia Commons search, probing a pasted URL, and keeping a
// copy of each chosen image beside the bulletin so it can be downloaded later.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isIso, textOf } from './util.mjs';
import { USER_AGENT } from './oca.mjs';
import { HttpError } from './store.mjs';

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const MAX_BYTES = 15 * 1024 * 1024;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
export const MIN_SHORT_SIDE = 400;

/** Width and height from the image bytes themselves (JPEG, PNG, GIF, WebP). */
export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), mime: 'image/png' };
  }
  if (buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), mime: 'image/gif' };
  }
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, mime: 'image/webp' };
    if (chunk === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1, mime: 'image/webp' };
    }
    if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1, mime: 'image/webp' };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8), DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), mime: 'image/jpeg' };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Only public http(s) hosts. This server runs on the parish laptop, and a pasted
 *  URL should never be able to make it fetch something on the local network. */
export function checkPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new HttpError(400, 'not a valid URL'); }
  if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, 'only http and https URLs');
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost') || !h.includes('.') && !h.includes(':') ||
      /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === '::1' || /^f[cd]/.test(h) || /^fe80/.test(h)) {
    throw new HttpError(400, 'local and private addresses are not allowed');
  }
  return u.toString();
}

async function fetchImage(url, fetchImpl) {
  const r = await fetchImpl(checkPublicUrl(url), {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'image/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000)
  });
  if (!r.ok) throw new HttpError(502, `image fetch failed: ${r.status}`);
  const len = Number(r.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new HttpError(413, 'image is larger than 15 MB');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new HttpError(413, 'image is larger than 15 MB');
  const size = imageSize(buf);
  if (!size) throw new HttpError(415, 'not a JPEG, PNG, GIF or WebP image');
  return { buf, ...size };
}

export function createImages({ store, fetchImpl = fetch }) {
  async function commonsApi(params) {
    const qs = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
    const r = await fetchImpl(`${COMMONS_API}?${qs}`, {
      headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) throw new HttpError(502, 'Wikimedia Commons returned ' + r.status);
    return r.json();
  }

  // Commons appends utm_ tracking to thumbnail URLs; the email does not need it.
  const clean = u => {
    try { const x = new URL(u); [...x.searchParams.keys()].filter(k => k.startsWith('utm_')).forEach(k => x.searchParams.delete(k)); return x.toString(); }
    catch { return u; }
  };
  function shape(p) {
    const ii = p.imageinfo?.[0];
    if (!ii) return null;
    const meta = ii.extmetadata || {};
    return {
      title: p.title,
      pageUrl: ii.descriptionurl,
      original: clean(ii.url),
      thumb: clean(ii.thumburl || ii.url),
      width: ii.width,
      height: ii.height,
      mime: ii.mime,
      license: textOf(meta.LicenseShortName?.value || ''),
      artist: textOf(meta.Artist?.value || '').slice(0, 200)
    };
  }

  /** File-namespace search on Commons, medium-to-large raster images only. */
  async function commonsSearch(q) {
    q = String(q || '').trim();
    if (!q) throw new HttpError(400, 'query required');
    const j = await commonsApi({
      action: 'query', generator: 'search', gsrsearch: `${q} filetype:bitmap`, gsrnamespace: '6',
      gsrlimit: '40', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata',
      iiextmetadatafilter: 'LicenseShortName|Artist', iiurlwidth: '330'
    });
    const pages = (j.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0));
    return pages.map(shape).filter(x => x && EXT[x.mime] && Math.min(x.width, x.height) >= MIN_SHORT_SIDE);
  }

  /** The email-sized rendition of one Commons file: a ~960px thumbnail, or the
   *  original when it is already smaller. */
  async function commonsEmailUrl(title) {
    const j = await commonsApi({
      action: 'query', titles: title, prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata',
      iiextmetadatafilter: 'LicenseShortName|Artist', iiurlwidth: '960'
    });
    const p = j.query?.pages?.[0];
    const s = p && shape(p);
    if (!s) throw new HttpError(404, 'Commons file not found');
    return { ...s, url: s.width > 960 ? s.thumb : s.original };
  }

  async function probe(url) {
    const { buf, width, height, mime } = await fetchImage(url, fetchImpl);
    return { url, width, height, mime, bytes: buf.length };
  }

  /** Download the chosen image into data/bulletins/<date>/images/<key>.<ext>. */
  async function pick({ date, key, url, source, license, credit, pageUrl, commonsTitle }) {
    if (!isIso(date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
    if (!/^[\w-]{1,80}$/.test(String(key || ''))) throw new HttpError(400, 'bad image key');
    let meta = { source: source || 'url', license: license || '', credit: credit || '', pageUrl: pageUrl || '' };
    if (commonsTitle) {
      const c = await commonsEmailUrl(commonsTitle);
      url = c.url;
      meta = { source: 'commons', license: c.license, credit: c.artist, pageUrl: c.pageUrl };
    }
    const img = await fetchImage(url, fetchImpl);
    const dir = store.imagesDir(date);
    await fs.mkdir(dir, { recursive: true });
    for (const ext of Object.values(EXT)) await fs.rm(path.join(dir, `${key}.${ext}`), { force: true });
    const file = `${key}.${EXT[img.mime]}`;
    await fs.writeFile(path.join(dir, file), img.buf);
    return { url, file, width: img.width, height: img.height, mime: img.mime, bytes: img.buf.length, ...meta };
  }

  async function file(date, name) {
    if (!isIso(date) || !/^[\w-]{1,80}\.(jpg|png|webp|gif)$/.test(String(name || ''))) {
      throw new HttpError(400, 'bad file');
    }
    const full = path.join(store.imagesDir(date), name);
    try { return { buf: await fs.readFile(full), ext: name.split('.').pop() }; }
    catch { throw new HttpError(404, 'image not found'); }
  }

  return { commonsSearch, probe, pick, file };
}
