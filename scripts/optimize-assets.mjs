#!/usr/bin/env node
// Converts raw media in assets-src/ into web-ready files in assets/.
// Usage: node scripts/optimize-assets.mjs [--force]
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import sharp from 'sharp';
import { ROOT, listFiles } from './lib/fs.mjs';

const run = promisify(execFile);
const SRC_DIR = path.join(ROOT, 'assets-src');
const OUT_DIR = path.join(ROOT, 'assets');
const force = process.argv.includes('--force');

const IMAGE = { maxWidth: 1600, quality: 80 };
const VIDEO = { maxWidth: 1280, crf: 28, posterQuality: 75 };

const RASTER = new Set(['.png', '.jpg', '.jpeg', '.tif', '.tiff']);
const VIDEOS = new Set(['.mp4', '.mov', '.webm', '.mkv']);

// og/ images must stay PNG/JPEG for social crawlers.
const KEEP_FORMAT_PREFIXES = ['og/'];

const withExt = (rel, ext) => rel.replace(/\.[^.]+$/, ext);

async function isFresh(src, outs) {
  if (force) return false;
  const srcTime = (await stat(src)).mtimeMs;
  for (const out of outs) {
    try {
      if ((await stat(out)).mtimeMs < srcTime) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function optimizeImage(src, rel) {
  const outRel = withExt(rel, '.webp');
  const out = path.join(OUT_DIR, outRel);
  if (await isFresh(src, [out])) return [outRel, 'skip'];
  await sharp(src)
    .rotate()
    .resize({ width: IMAGE.maxWidth, withoutEnlargement: true })
    .webp({ quality: IMAGE.quality, effort: 6 })
    .toFile(out);
  return [outRel, 'webp'];
}

async function optimizeKeptImage(src, rel) {
  const out = path.join(OUT_DIR, rel);
  if (await isFresh(src, [out])) return [rel, 'skip'];
  const ext = path.extname(rel).toLowerCase();
  const pipeline = sharp(src);
  if (ext === '.png') pipeline.png({ compressionLevel: 9, palette: true });
  else pipeline.jpeg({ quality: 82, mozjpeg: true });
  await pipeline.toFile(out);
  return [rel, ext.slice(1)];
}

async function optimizeVideo(src, rel) {
  const outRel = withExt(rel, '.mp4');
  const posterRel = withExt(rel, '-poster.webp');
  const out = path.join(OUT_DIR, outRel);
  const poster = path.join(OUT_DIR, posterRel);
  if (await isFresh(src, [out, poster])) return [outRel, 'skip'];

  await run(ffmpegPath, [
    '-y',
    '-loglevel',
    'error',
    '-i',
    src,
    '-map',
    '0:v:0',
    '-map_metadata',
    '-1',
    '-vf',
    `scale='min(${VIDEO.maxWidth},iw)':-2`,
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    String(VIDEO.crf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-an',
    out,
  ]);

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'poster-'));
  try {
    const frame = path.join(tmp, 'frame.png');
    await run(ffmpegPath, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      out,
      '-frames:v',
      '1',
      frame,
    ]);
    await sharp(frame).webp({ quality: VIDEO.posterQuality }).toFile(poster);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return [`${outRel} + ${posterRel}`, 'h264'];
}

async function processFile(src) {
  const rel = path.relative(SRC_DIR, src).split(path.sep).join('/');
  const ext = path.extname(rel).toLowerCase();
  await mkdir(path.dirname(path.join(OUT_DIR, rel)), { recursive: true });

  if (VIDEOS.has(ext)) return optimizeVideo(src, rel);
  if (RASTER.has(ext)) {
    return KEEP_FORMAT_PREFIXES.some((p) => rel.startsWith(p))
      ? optimizeKeptImage(src, rel)
      : optimizeImage(src, rel);
  }

  const out = path.join(OUT_DIR, rel);
  if (await isFresh(src, [out])) return [rel, 'skip'];
  await copyFile(src, out);
  return [rel, 'copy'];
}

const files = await listFiles(SRC_DIR);
if (files.length === 0) {
  console.log('No files in assets-src/; nothing to optimize.');
  process.exit(0);
}

for (const file of files) {
  const before = (await stat(file)).size;
  const [outRel, action] = await processFile(file);
  const target = path.join(OUT_DIR, outRel.split(' + ')[0]);
  const after = (await stat(target)).size;
  const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
  console.log(`${action.padEnd(5)} ${outRel}  ${kb(before)} -> ${kb(after)}`);
}
