#!/usr/bin/env node
/**
 * Package the extension: copy the widget into it, draw the icons, and zip a
 * Chromium build and a Firefox build into dist/. No dependencies.
 *
 *   node scripts/build-extension.mjs [--api https://feature.agent.pit.world]
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const API = (arg('api', process.env.FEATURE_AGENT_API || 'https://feature.agent.pit.world')).replace(/\/+$/, '');
const DIST = join(ROOT, 'dist');

/* --------------------------------------------------------------- png -- */
function png(size) {
  const px = Buffer.alloc(size * size * 4);
  const s = size / 64; // drawn on a 64 grid
  const inRound = (x, y, x0, y0, w, h, r) => {
    const dx = Math.max(x0 + r - x, 0, x - (x0 + w - r));
    const dy = Math.max(y0 + r - y, 0, y - (y0 + h - r));
    return x >= x0 && x <= x0 + w && y >= y0 && y <= y0 + h && dx * dx + dy * dy <= r * r;
  };
  const capsule = (x, y, x1, y1, x2, y2, r) => {
    const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
    return (x - (x1 + t * (x2 - x1))) ** 2 + (y - (y1 + t * (y2 - y1))) ** 2 <= r * r;
  };
  const colorAt = (x, y) => {
    if (capsule(x, y, 32, 19, 32, 45, 4) || capsule(x, y, 19, 32, 45, 32, 4)) return [255, 179, 71, 255];
    if (!inRound(x, y, 4, 4, 56, 56, 15)) return [0, 0, 0, 0];
    if (!inRound(x, y, 7.5, 7.5, 49, 49, 11.5)) return [94, 234, 212, 255];
    return [11, 15, 20, 255];
  };
  const N = 4; // supersampling
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const acc = [0, 0, 0, 0];
      for (let a = 0; a < N; a++) {
        for (let b = 0; b < N; b++) {
          const c = colorAt((i + (a + 0.5) / N) / s, (j + (b + 0.5) / N) / s);
          acc[0] += c[0] * c[3];
          acc[1] += c[1] * c[3];
          acc[2] += c[2] * c[3];
          acc[3] += c[3];
        }
      }
      const o = (j * size + i) * 4;
      px[o] = acc[3] ? acc[0] / acc[3] : 0;
      px[o + 1] = acc[3] ? acc[1] / acc[3] : 0;
      px[o + 2] = acc[3] ? acc[2] / acc[3] : 0;
      px[o + 3] = acc[3] / (N * N);
    }
  }
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let j = 0; j < size; j++) px.copy(raw, j * (size * 4 + 1) + 1, j * size * 4, (j + 1) * size * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/* --------------------------------------------------------------- zip -- */
function walk(dir) {
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function zip(dir) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const file of walk(dir)) {
    const name = Buffer.from(relative(dir, file).split('\\').join('/'));
    const data = readFileSync(file);
    const packed = deflateRawSync(data, { level: 9 });
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(0x21, 12); // 1980-01-01: the same bytes every build
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    local.push(head, name, packed);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    head.copy(c, 8, 6, 30); // flags .. name length
    c.writeUInt32LE(0o644 << 16, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + packed.length;
  }
  const dirBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dirBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dirBytes, end]);
}

/* ------------------------------------------------------------- build -- */
function stage(target) {
  const out = join(DIST, target);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'feature-agent'), { recursive: true });
  mkdirSync(join(out, 'icons'), { recursive: true });
  for (const f of ['background.js', 'options.html', 'options.js']) cpSync(join(ROOT, 'extension', f), join(out, f));
  for (const f of ['background.js', 'content.js', 'runtime.js']) cpSync(join(ROOT, 'packages/widget/src', f), join(out, 'feature-agent', f));
  for (const s of [16, 32, 48, 128]) writeFileSync(join(out, 'icons', `${s}.png`), png(s));
  writeFileSync(join(out, 'config.js'), `export const API = ${JSON.stringify(API)};\n`);
  const manifest = JSON.parse(readFileSync(join(ROOT, 'extension/manifest.json'), 'utf8'));
  manifest.version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  if (target === 'firefox') {
    // Firefox: an event page instead of a service worker, and userScripts is asked for at run time.
    manifest.background = { scripts: ['background.js'], type: 'module' };
    manifest.permissions = manifest.permissions.filter((p) => p !== 'userScripts');
    manifest.optional_permissions = ['userScripts'];
    manifest.browser_specific_settings = { gecko: { id: 'feature-agent@profullstack.com', strict_min_version: '136.0' } };
    delete manifest.minimum_chrome_version;
  }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return out;
}

mkdirSync(DIST, { recursive: true });
const chrome = stage('extension');
const firefox = stage('firefox');
writeFileSync(join(DIST, 'feature-agent-extension.zip'), zip(chrome));
writeFileSync(join(DIST, 'feature-agent-firefox.zip'), zip(firefox));
console.log(`extension built for ${API}: dist/extension (load unpacked), dist/feature-agent-extension.zip, dist/feature-agent-firefox.zip`);
