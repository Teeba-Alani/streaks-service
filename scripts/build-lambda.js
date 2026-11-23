/**
 * Builds dist/finalize-challenges.zip from lambda/finalize-challenges/index.js.
 * A tiny built-in zip writer (single file, no compression) so you need no extra tools or packages.
 *   npm run build:lambda
 */
const fs = require('fs');
const path = require('path');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
};

function zipSingleFile(name, data) {
  const nameBuf = Buffer.from(name);
  const crc = crc32(data);
  const dosTime = 0; const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;        // fixed date: builds are reproducible

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
  local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(0x031e, 4); central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8); central.writeUInt16LE(0, 10); central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
  central.writeUInt32LE(0, 42);

  const cdOffset = local.length + nameBuf.length + data.length;
  const cdSize = central.length + nameBuf.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cdSize, 12); end.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([local, nameBuf, data, central, nameBuf, end]);
}

const src = path.join(__dirname, '..', 'lambda', 'finalize-challenges', 'index.js');
const out = path.join(__dirname, '..', 'dist', 'finalize-challenges.zip');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, zipSingleFile('index.js', fs.readFileSync(src)));
console.log(`Built ${path.relative(process.cwd(), out)}`);
