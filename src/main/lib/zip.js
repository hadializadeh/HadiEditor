'use strict';
// Minimal ZIP writer (no dependencies). Files are deflated unless they are already compressed.
const fs = require('fs');
const zlib = require('zlib');

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const SKIP = /\.(jpe?g|png|gif|webp|mp4|webm|mp3|ogg|zip|rar|7z|woff2?|pdf)$/i;

// files: [{ abs, name }]  (name uses "/" separators)
function writeZip(zipPath, files) {
  const fd = fs.openSync(zipPath, 'w');
  const central = [];
  let offset = 0;
  try {
    for (const f of files) {
      const data = fs.readFileSync(f.abs), st = fs.statSync(f.abs);
      const name = Buffer.from(f.name, 'utf8');
      const packed = SKIP.test(f.name) || data.length < 64 ? data : zlib.deflateRawSync(data);
      const method = packed === data || packed.length >= data.length ? 0 : 8;
      const body = method === 0 ? data : packed;
      const crc = crc32(data), d = st.mtime;
      const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
      const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8);
      h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26);
      fs.writeSync(fd, h); fs.writeSync(fd, name); fs.writeSync(fd, body);
      central.push({ name, method, time, date, crc, csize: body.length, size: data.length, offset });
      offset += 30 + name.length + body.length;
    }
    let cdSize = 0;
    for (const c of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(c.method, 10); h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14); h.writeUInt32LE(c.crc, 16);
      h.writeUInt32LE(c.csize, 20); h.writeUInt32LE(c.size, 24); h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE(c.offset, 42);
      fs.writeSync(fd, h); fs.writeSync(fd, c.name);
      cdSize += 46 + c.name.length;
    }
    const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length, 8); e.writeUInt16LE(central.length, 10);
    e.writeUInt32LE(cdSize, 12); e.writeUInt32LE(offset, 16);
    fs.writeSync(fd, e);
  } finally { fs.closeSync(fd); }
}

module.exports = { writeZip };
