#!/usr/bin/env node
/**
 * Image metadata stripping for photos sent to the bot as files.
 * Run: node scripts/testStripMetadata.mjs
 */
import {
  stripImageMetadata,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata,
} from '../lib/telegram/stripMetadata.js';

let failed = 0;
function assert(cond, label) {
  console.log(`  ${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failed += 1;
}

const enc = (text) => [...new TextEncoder().encode(text)];
const bytesOf = (...parts) => new Uint8Array(parts.flat());
const has = (bytes, text) => new TextDecoder('latin1').decode(bytes).includes(text);
const be16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const be32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const le32 = (n) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];

// --- JPEG ---
const segment = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const app0 = segment(0xe0, enc('JFIF\0\x01\x01'));
const exif = segment(0xe1, enc('Exif\0\0GPS 50.41 80.23 iPhone'));
const xmp = segment(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>'));
const iptc = segment(0xed, enc('Photoshop 3.0\0IPTC place'));
const comment = segment(0xfe, enc('taken at home'));
const dqt = segment(0xdb, [0, 1, 2, 3]);
const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];
const jpeg = bytesOf([0xff, 0xd8], app0, exif, xmp, iptc, comment, dqt, scan, [0xff, 0xd9]);

console.log('JPEG');
{
  const out = stripJpegMetadata(jpeg);
  assert(out instanceof Uint8Array, 'returns a Uint8Array');
  assert(!has(out, 'Exif') && !has(out, 'GPS'), 'drops the Exif segment');
  assert(!has(out, 'xmpmeta'), 'drops the XMP segment');
  assert(!has(out, 'IPTC') && !has(out, 'taken at home'), 'drops IPTC and the comment');
  assert(has(out, 'JFIF'), 'keeps the JFIF header');
  const expected = bytesOf([0xff, 0xd8], app0, dqt, scan, [0xff, 0xd9]);
  assert(
    out.length === expected.length && out.every((value, index) => value === expected[index]),
    'keeps the tables and the image data byte for byte',
  );
  assert(
    stripJpegMetadata(jpeg.buffer) !== null,
    'takes an ArrayBuffer too (what downloadFile gives)',
  );
  const clean = bytesOf([0xff, 0xd8], app0, dqt, scan, [0xff, 0xd9]);
  assert(stripJpegMetadata(clean).length === clean.length, 'a clean JPEG stays the same');
}
{
  // Phones append previews / HDR gain maps after the main image, each with its own Exif.
  const appended = bytesOf([0xff, 0xd8], exif, dqt, scan, [0xff, 0xd9]);
  const withAppended = bytesOf([0xff, 0xd8], app0, dqt, scan, [0xff, 0xd9], appended);
  const out = stripJpegMetadata(withAppended);
  const expected = bytesOf([0xff, 0xd8], app0, dqt, scan, [0xff, 0xd9]);
  assert(out !== null && !has(out, 'GPS') && !has(out, 'Exif'), 'drops Exif of an appended image');
  assert(out !== null && out.length === expected.length, 'cuts the file at the end of the main image');
  // Progressive JPEG: metadata between two scans is dropped, both scans are kept.
  const progressive = bytesOf([0xff, 0xd8], app0, dqt, scan, exif, scan, [0xff, 0xd9]);
  const outProgressive = stripJpegMetadata(progressive);
  const twoScans = bytesOf([0xff, 0xd8], app0, dqt, scan, scan, [0xff, 0xd9]);
  assert(
    outProgressive !== null && !has(outProgressive, 'GPS') && outProgressive.length === twoScans.length,
    'keeps every scan and drops metadata between them',
  );
  assert(
    stripJpegMetadata(bytesOf([0xff, 0xd8], app0, dqt, scan)) === null,
    'image data without an end marker is refused',
  );
}
assert(stripJpegMetadata(new Uint8Array(16)) === null, 'zero bytes are not a JPEG');
assert(stripJpegMetadata(bytesOf([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00])) === null, 'cut-off JPEG');

// --- PNG ---
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ihdr = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
const idat = chunk('IDAT', [1, 2, 3]);
const iend = chunk('IEND', []);
const png = bytesOf(
  signature,
  ihdr,
  chunk('tEXt', enc('Author\0Someone')),
  chunk('eXIf', enc('MM\0*GPS')),
  chunk('iTXt', enc('XML:com.adobe.xmp\0\0\0\0\0<x/>')),
  chunk('zTXt', enc('Comment\0\0zz')),
  idat,
  iend,
);

console.log('PNG');
{
  const out = stripPngMetadata(png);
  const expected = bytesOf(signature, ihdr, idat, iend);
  assert(!has(out, 'eXIf') && !has(out, 'GPS'), 'drops eXIf');
  assert(!has(out, 'tEXt') && !has(out, 'iTXt') && !has(out, 'zTXt'), 'drops the text chunks');
  assert(
    out.length === expected.length && out.every((value, index) => value === expected[index]),
    'keeps IHDR, IDAT and IEND byte for byte',
  );
}
assert(stripPngMetadata(new Uint8Array(16)) === null, 'zero bytes are not a PNG');
assert(stripPngMetadata(bytesOf(signature, ihdr)) === null, 'a PNG without IEND is refused');

// --- WebP ---
const riffChunk = (type, data) => [
  ...enc(type),
  ...le32(data.length),
  ...data,
  ...(data.length % 2 ? [0] : []),
];
const vp8x = riffChunk('VP8X', [0x0c | 0x10, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const vp8 = riffChunk('VP8 ', [9, 8, 7]); // odd size: one pad byte
const webpBody = [
  ...enc('WEBP'),
  ...vp8x,
  ...vp8,
  ...riffChunk('EXIF', enc('MM\0*GPS')),
  ...riffChunk('XMP ', enc('<x:xmpmeta/>')),
];
const webp = bytesOf(enc('RIFF'), le32(webpBody.length), webpBody);

console.log('WebP');
{
  const out = stripWebpMetadata(webp);
  assert(!has(out, 'EXIF') && !has(out, 'GPS'), 'drops EXIF');
  assert(!has(out, 'XMP ') && !has(out, 'xmpmeta'), 'drops XMP');
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  assert(view.getUint32(4, true) === out.length - 8, 'the RIFF size is written anew');
  assert(out[20] === 0x10, 'the VP8X flags lose EXIF and XMP and keep the alpha flag');
  assert(has(out, 'VP8 ') && out.length === 12 + vp8x.length + vp8.length, 'keeps the image');
  assert(webp[20] === 0x1c, 'the input is not changed');
}
assert(stripWebpMetadata(new Uint8Array(16)) === null, 'zero bytes are not a WebP');

console.log('by type');
assert(stripImageMetadata(jpeg, 'image/jpeg') !== null, 'image/jpeg');
assert(stripImageMetadata(png, 'image/png') !== null, 'image/png');
assert(stripImageMetadata(webp, 'image/webp') !== null, 'image/webp');
assert(stripImageMetadata(jpeg, 'image/png') === null, 'a JPEG that claims to be a PNG');
assert(stripImageMetadata(jpeg, 'image/heic') === null, 'HEIC is not cleaned here');

console.log(failed === 0 ? '\nall passed' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
