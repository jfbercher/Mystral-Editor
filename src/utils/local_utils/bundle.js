/**
 * A course as one file: the zip this editor writes and reads.
 *
 * A document is never alone. It has annotations beside it, a bibliography it
 * cites, figures it shows, and -- when it runs Python -- a cache of what the
 * cells printed. On a machine whose folder can only be read, which is every
 * browser on an iPad, those files cannot be written back one by one, and
 * carrying them off means downloading each and finding them renamed on
 * arrival. One parcel solves that: it leaves as a single file, and on the
 * way in it is unpacked rather than opened, so whatever the browser called
 * it on the way matters not at all.
 *
 * It is a zip, and deliberately not an invented extension. A parcel one
 * cannot open without this editor is a trap -- the Files app on an iPad and
 * the Finder on a Mac both unpack a .zip with one tap, which is the answer
 * on the day something goes wrong.
 *
 * No dependency: the browser compresses and decompresses on its own through
 * CompressionStream, which Safari has had since 16.4. What is left to write
 * here is the container -- a few headers and a CRC -- and the rule for what
 * is worth compressing: text, yes; a PNG, no, since it is already deflated
 * and a second pass only costs time.
 */

/** The table every zip's checksum is read from, built once. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Already compressed, or too small to be worth the attempt. */
const STORED = /\.(png|jpe?g|gif|webp|avif|heic|mp4|mov|zip|gz|pdf|woff2?)$/i;

/** The time fields a zip carries, in the shape MS-DOS left behind. */
function dosTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.valueOf()) ? date : new Date();
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const utf8 = new TextEncoder();

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function view(length) {
  const buffer = new Uint8Array(length);
  const dv = new DataView(buffer.buffer);
  return { buffer, dv };
}

/**
 * The parcel, as a Blob.
 *
 * `entries` are `{ path, data, at }`: a path relative to the parcel's root,
 * the bytes or the text, and optionally the time to record. Paths are
 * written as UTF-8 with the flag that says so, since a figure may be called
 * anything at all.
 */
export async function makeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const path = String(entry.path).replace(/^\/+/, "");
    const raw = typeof entry.data === "string" ? utf8.encode(entry.data) : new Uint8Array(entry.data);
    const store = STORED.test(path) || raw.length < 256 || typeof CompressionStream === "undefined";
    const body = store ? raw : await deflate(raw);
    const name = utf8.encode(path);
    const sum = crc32(raw);
    const { time, date } = dosTime(entry.at);
    const local = view(30);
    local.dv.setUint32(0, 0x04034b50, true);
    local.dv.setUint16(4, 20, true);
    local.dv.setUint16(6, 0x0800, true); // the name is UTF-8
    local.dv.setUint16(8, store ? 0 : 8, true);
    local.dv.setUint16(10, time, true);
    local.dv.setUint16(12, date, true);
    local.dv.setUint32(14, sum, true);
    local.dv.setUint32(18, body.length, true);
    local.dv.setUint32(22, raw.length, true);
    local.dv.setUint16(26, name.length, true);
    parts.push(local.buffer, name, body);
    const head = view(46);
    head.dv.setUint32(0, 0x02014b50, true);
    head.dv.setUint16(4, 20, true);
    head.dv.setUint16(6, 20, true);
    head.dv.setUint16(8, 0x0800, true);
    head.dv.setUint16(10, store ? 0 : 8, true);
    head.dv.setUint16(12, time, true);
    head.dv.setUint16(14, date, true);
    head.dv.setUint32(16, sum, true);
    head.dv.setUint32(20, body.length, true);
    head.dv.setUint32(24, raw.length, true);
    head.dv.setUint16(28, name.length, true);
    head.dv.setUint32(42, offset, true);
    central.push(head.buffer, name);
    offset += local.buffer.length + name.length + body.length;
  }
  const size = central.reduce((n, part) => n + part.length, 0);
  const end = view(22);
  end.dv.setUint32(0, 0x06054b50, true);
  end.dv.setUint16(8, entries.length, true);
  end.dv.setUint16(10, entries.length, true);
  end.dv.setUint32(12, size, true);
  end.dv.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}

/**
 * What a parcel holds, read from its own index rather than by scanning.
 *
 * The central directory is the only part of a zip that is authoritative --
 * a file appended twice keeps both copies, and the index says which one
 * counts -- so it is read backwards from the end, as every unzip does.
 * Returns a Map of path to Uint8Array, in the order the index lists them.
 */
export async function readZip(source) {
  const bytes = new Uint8Array(source instanceof ArrayBuffer ? source : await source.arrayBuffer());
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 0xffff; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip: no end-of-directory record");
  const count = dv.getUint16(end + 10, true);
  let at = dv.getUint32(end + 16, true);
  const out = new Map();
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(at, true) !== 0x02014b50) throw new Error("not a zip: broken directory");
    const method = dv.getUint16(at + 10, true);
    const csize = dv.getUint32(at + 20, true);
    const nameLength = dv.getUint16(at + 28, true);
    const extraLength = dv.getUint16(at + 30, true);
    const commentLength = dv.getUint16(at + 32, true);
    const head = dv.getUint32(at + 42, true);
    const path = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // The local header repeats the name and may carry a different extra
    // field, so the data's own offset is read from it rather than guessed.
    const localName = dv.getUint16(head + 26, true);
    const localExtra = dv.getUint16(head + 28, true);
    const from = head + 30 + localName + localExtra;
    const body = bytes.subarray(from, from + csize);
    // A folder is an entry ending in a slash and holding nothing; the map is
    // of files, and the folders are the paths themselves.
    if (!path.endsWith("/")) out.set(path, method === 8 ? await inflate(body) : new Uint8Array(body));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}
