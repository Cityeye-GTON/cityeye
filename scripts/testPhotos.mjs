#!/usr/bin/env node
/** Photo checks, cleaning and private links. Run: node scripts/testPhotos.mjs */
import {
  cleanPhoto,
  MAX_PHOTO_BYTES,
  privatePhotoExists,
  privatePhotoKey,
  readLimited,
  sniffImageType,
  storePhoto,
  withSignedPhotos,
} from '../lib/server/photos.js';

let failed = 0;
function check(ok, label, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok ? '' : ` (${JSON.stringify(detail)})`}`);
  if (!ok) failed += 1;
}

const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
const GPS = 'GPS 43.2567 76.9286';
const exif = [...ascii('Exif'), 0, 0, ...ascii(GPS)];
const jpeg = new Uint8Array([
  ...[0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2],
  ...exif,
  ...[0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9],
]);
const has = (bytes, text) => Buffer.from(bytes).includes(text);

check(has(jpeg, GPS), 'the sample photo holds a GPS point');
const clean = cleanPhoto(jpeg);
check(clean?.type === 'image/jpeg' && !has(clean.bytes, GPS), 'it is gone after cleaning');
check(has(clean.bytes, Buffer.from([1, 2, 3])), 'the picture itself stays');

check(sniffImageType(new Uint8Array(ascii('<svg onload=alert(1)>'))) === null, 'svg is refused');
check(cleanPhoto(new Uint8Array(ascii('<html></html>'))) === null, 'html is refused');
check(cleanPhoto(new Uint8Array([0, 0, 0, 24, ...ascii('ftypheic')])) === null, 'HEIC is refused');
check(cleanPhoto(new Uint8Array()) === null, 'an empty file is refused');
check(cleanPhoto(new Uint8Array([0xff, 0xd8, 0xff])) === null, 'a cut-off JPEG is refused');

const request = (chunks, headers = {}) => ({
  headers: new Headers(headers),
  body: new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }),
});
const half = new Uint8Array(6);
check((await readLimited(request([half, half]), 12))?.length === 12, 'a body at the limit passes');
check((await readLimited(request([half, half]), 11)) === null, 'one byte over is refused');
check(
  (await readLimited(request([half, half], { 'content-length': '1' }), 11)) === null,
  'a false Content-Length does not help',
);
check(
  (await readLimited(request([], { 'content-length': String(MAX_PHOTO_BYTES + 1) }))) === null,
  'a large declared size is refused at once',
);

check(privatePhotoKey('appeal-photos/report-1.jpg') === 'report-1.jpg', 'a private reference');
for (const bad of [
  'appeal-photos/../reports-images/x.jpg',
  'appeal-photos/a/b.jpg',
  'https://x/appeal-photos/a.jpg',
  'reports-images/a.jpg',
  'appeal-photos/a.jpg?x=1',
  null,
  {},
]) {
  check(privatePhotoKey(bad) === null, `not a private reference: ${JSON.stringify(bad)}`);
}

function fakeStorage({ existing = [], signError = null } = {}) {
  const calls = [];
  return {
    calls,
    storage: {
      from: (bucket) => ({
        upload: async (key, bytes, options) => {
          calls.push({ bucket, key, options });
          return { error: null };
        },
        getPublicUrl: (key) => ({ data: { publicUrl: `https://public/${bucket}/${key}` } }),
        exists: async (key) => ({
          data: bucket === 'appeal-photos' && existing.includes(key),
          error: null,
        }),
        createSignedUrls: async (keys, seconds) => {
          calls.push({ bucket, keys, seconds });
          return signError
            ? { data: null, error: { message: signError } }
            : { data: keys.map((path) => ({ path, signedUrl: `https://signed/${path}` })) };
        },
      }),
    },
  };
}

{
  const db = fakeStorage();
  const ref = await storePhoto(db, clean, { prefix: 'report', isPrivate: true });
  check(db.calls[0].bucket === 'appeal-photos', 'a private photo goes to the private bucket');
  check(privatePhotoKey(ref) === db.calls[0].key, 'and comes back as a reference, not a URL', ref);
  const url = await storePhoto(db, clean, { prefix: 'after', isPrivate: false });
  check(url.startsWith('https://public/reports-images/after-'), 'a public one gets its URL', url);
}
{
  const db = fakeStorage({ existing: ['real.jpg'] });
  check(await privatePhotoExists(db, 'appeal-photos/real.jpg'), 'an uploaded photo is accepted');
  check(!(await privatePhotoExists(db, 'appeal-photos/fake.jpg')), 'a made-up one is not');
  check(!(await privatePhotoExists(db, 'https://public/real.jpg')), 'a public URL is not');
}
{
  const rows = [
    { id: 1, photo_url: 'appeal-photos/a.jpg' },
    { id: 2, photo_url: 'https://old/public.jpg' },
    { id: 3, photo_url: null },
  ];
  const db = fakeStorage();
  const signed = await withSignedPhotos(db, rows);
  check(
    signed[0].photo_url === 'https://signed/a.jpg' &&
      signed[1].photo_url === rows[1].photo_url &&
      signed[2].photo_url === null,
    'staff get a link to private photos; old ones are unchanged',
    signed,
  );
  check(db.calls[0].seconds <= 600, 'the link is short-lived');
  console.error = () => {};
  const broken = await withSignedPhotos(fakeStorage({ signError: 'down' }), rows);
  check(
    broken.length === 3 && broken[0].photo_url === null,
    'no link: the appeal is still shown, without its photo',
    broken,
  );
}

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
