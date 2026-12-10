'use strict';

const fs = require('fs');
const path = require('path');

const buildDir = path.join(__dirname, '..', 'build');
const sizes = [16, 32, 48, 64, 128, 256];
const images = sizes.map((size) => ({
  size,
  data: fs.readFileSync(path.join(buildDir, `icon-${size}.png`)),
}));

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

const directory = Buffer.alloc(16 * images.length);
let offset = 6 + directory.length;
images.forEach((image, index) => {
  const entry = 16 * index;
  directory.writeUInt8(image.size >= 256 ? 0 : image.size, entry);
  directory.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1);
  directory.writeUInt8(0, entry + 2);
  directory.writeUInt8(0, entry + 3);
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(image.data.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += image.data.length;
});

fs.writeFileSync(
  path.join(buildDir, 'icon.ico'),
  Buffer.concat([header, directory, ...images.map((image) => image.data)]),
);
for (const size of sizes) {
  try { fs.unlinkSync(path.join(buildDir, `icon-${size}.png`)); } catch { /* ignore */ }
}
console.log(`ICO icon created with ${sizes.length} sizes`);
