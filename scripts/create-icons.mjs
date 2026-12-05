import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const type = Buffer.from(name),
    length = Buffer.alloc(4),
    crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
  return Buffer.concat([length, type, data, crc]);
}
mkdirSync('public/icons', { recursive: true });
for (const size of [192, 512]) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const px = x / size,
        py = y / size;
      const book =
        ((Math.abs(px - 0.24) < 0.021 || Math.abs(px - 0.76) < 0.021) && py > 0.27 && py < 0.74) ||
        (Math.abs(px - 0.5) < 0.018 && py > 0.28 && py < 0.77) ||
        ((Math.abs(py - 0.27) < 0.018 || Math.abs(py - 0.73) < 0.018) && px > 0.24 && px < 0.76);
      const color = book ? [233, 214, 170, 255] : [24, 55, 71, 255];
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      for (let i = 0; i < 4; i++) raw[offset + i] = color[i];
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  writeFileSync(
    `public/icons/icon-${size}.png`,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
