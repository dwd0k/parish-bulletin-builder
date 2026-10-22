// Drafts, finals, and the vault export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStore, safeFilename } from '../lib/store.mjs';
import { imageSize, checkPublicUrl } from '../lib/images.mjs';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'pbb-st-'));

test('a draft round-trips and shows in the list', async () => {
  const s = createStore({ dataDir: tmp(), vaultDir: tmp() });
  await s.put('2099-01-04', { principal: 'Test Saint', weekDesc: '30th Week after Pentecost' });
  const b = await s.get('2099-01-04');
  assert.equal(b.status, 'draft');
  assert.equal(b.state.principal, 'Test Saint');
  const list = await s.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].weekDesc, '30th Week after Pentecost');
});

test('a final is appended and written to the vault, and never silently overwritten', async () => {
  const vault = tmp();
  const s = createStore({ dataDir: tmp(), vaultDir: vault });
  const name = '2099-01-04 - 30th Week after Pentecost (Test Saint).md';
  const r = await s.saveFinal('2099-01-04', { md: '# one\n', filename: name, exportToVault: true });
  assert.equal(r.finals, 1);
  assert.equal(readFileSync(path.join(vault, name), 'utf8'), '# one\n');

  await assert.rejects(
    s.saveFinal('2099-01-04', { md: '# two\n', filename: name, exportToVault: true }),
    err => err.status === 409
  );
  assert.equal(readFileSync(path.join(vault, name), 'utf8'), '# one\n');

  const r2 = await s.saveFinal('2099-01-04', { md: '# two\n', filename: name, exportToVault: true, overwrite: true });
  assert.equal(r2.finals, 2);
  assert.equal(readFileSync(path.join(vault, name), 'utf8'), '# two\n');
  assert.equal((await s.get('2099-01-04')).status, 'final');
});

test('filenames cannot leave the vault folder', () => {
  assert.equal(safeFilename('a/b: c.md'), 'a-b - c.md');
  assert.throws(() => safeFilename('../../etc/passwd'));
  assert.equal(safeFilename('2099-01-04 - x'), '2099-01-04 - x.md');
});

test('bad dates are refused', async () => {
  const s = createStore({ dataDir: tmp(), vaultDir: tmp() });
  await assert.rejects(s.put('../etc', {}), err => err.status === 400);
});

test('image sizes come from the bytes', () => {
  const png = Buffer.alloc(32);
  png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(640, 16); png.writeUInt32BE(480, 20);
  assert.deepEqual(imageSize(png), { width: 640, height: 480, mime: 'image/png' });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x99, 0x00, 0xe6, 0x03]);
  assert.deepEqual(imageSize(jpg), { width: 230, height: 921, mime: 'image/jpeg' });
  assert.equal(imageSize(Buffer.from('not an image at all, just text')), null);
});

test('pasted image URLs must be public', () => {
  assert.ok(checkPublicUrl('https://images.oca.org/icons/lg/august/0823.irenaeus-lyons.jpg'));
  for (const bad of ['http://localhost/x.jpg', 'http://127.0.0.1:8731/api/config', 'http://192.168.1.5/a.png', 'file:///etc/hosts', 'http://intranet/a.jpg']) {
    assert.throws(() => checkPublicUrl(bad), bad);
  }
});
