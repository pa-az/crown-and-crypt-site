#!/usr/bin/env node
/*
 * build-itch-zip.js
 * -----------------
 * Packages the browser teaser (play/index.html + fonts/ + brand/ + assets/img/ +
 * assets/sfx/) into an itch.io-ready HTML5 ZIP with index.html at the archive root.
 *
 * Rewrites relative paths in memory without modifying play/index.html:
 *   ../assets/img/ -> assets/img/
 *   ../assets/sfx/ -> assets/sfx/
 *   location.href = "../" -> window.open("https://pa-az.github.io/crown-and-crypt-site/", "_blank", "noopener")
 *
 * Output defaults to ../itch/crown-and-crypt-itch-demo.zip (outside git repos).
 *
 * Usage: node tools/build-itch-zip.js [output.zip]
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SITE_DIR = path.resolve(__dirname, '..');
const PLAY_DIR = path.join(SITE_DIR, 'play');
const ASSETS_DIR = path.join(SITE_DIR, 'assets');
const OUT_ZIP = path.resolve(
  process.argv[2] || path.join(SITE_DIR, '..', 'itch', 'crown-and-crypt-itch-demo.zip')
);
const STAGE_DIR = '/Users/p.aa.z/.gemini/antigravity/brain/13e1b6d3-c5d9-4b40-b598-14c78b237034/scratch/itch-stage';

function copyDirClean(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '__MACOSX') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while ((pos = haystack.indexOf(needle, pos)) !== -1) {
    count++;
    pos += needle.length;
  }
  return count;
}

function main() {
  const srcHtmlPath = path.join(PLAY_DIR, 'index.html');
  let html = fs.readFileSync(srcHtmlPath, 'utf8');

  const imgCount = countOccurrences(html, '../assets/img/');
  const sfxCount = countOccurrences(html, '../assets/sfx/');
  const hrefCount = countOccurrences(html, 'location.href = "../"');

  if (imgCount < 100) {
    throw new Error(`Expected >= 100 ../assets/img/ matches, got ${imgCount}`);
  }
  if (sfxCount < 50) {
    throw new Error(`Expected >= 50 ../assets/sfx/ matches, got ${sfxCount}`);
  }
  if (hrefCount !== 1) {
    throw new Error(`Expected exactly 1 location.href = "../" match, got ${hrefCount}`);
  }

  html = html.split('../assets/img/').join('assets/img/');
  html = html.split('../assets/sfx/').join('assets/sfx/');
  html = html.replace(
    'location.href = "../"',
    'window.open("https://pa-az.github.io/crown-and-crypt-site/", "_blank", "noopener")'
  );

  if (html.includes('../assets/')) {
    throw new Error('Unexpected leftover ../assets/ reference after rewrite');
  }
  if (html.includes('location.href = "../"')) {
    throw new Error('Unexpected leftover location.href = "../" after rewrite');
  }

  // Clean and stage files
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_DIR, { recursive: true });

  fs.writeFileSync(path.join(STAGE_DIR, 'index.html'), html, 'utf8');
  copyDirClean(path.join(PLAY_DIR, 'fonts'), path.join(STAGE_DIR, 'fonts'));
  copyDirClean(path.join(PLAY_DIR, 'brand'), path.join(STAGE_DIR, 'brand'));
  copyDirClean(path.join(ASSETS_DIR, 'img'), path.join(STAGE_DIR, 'assets', 'img'));
  copyDirClean(path.join(ASSETS_DIR, 'sfx'), path.join(STAGE_DIR, 'assets', 'sfx'));

  // Verify every quoted/url() local asset path referenced in index.html exists in STAGE_DIR
  const refRe = /(?<=["'(])(?:assets|fonts|brand)\/[A-Za-z0-9._\/-]+(?=["')?#])/g;
  const htmlRefs = new Set(html.match(refRe) || []);
  const missing = [];
  for (const rel of htmlRefs) {
    const cleanRel = rel.split('?')[0].split('#')[0];
    if (cleanRel.endsWith('/')) continue;
    const full = path.join(STAGE_DIR, cleanRel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      missing.push(cleanRel);
    }
  }

  // Verify every url(...) inside staged fonts/fonts.css exists
  const fontsCssPath = path.join(STAGE_DIR, 'fonts', 'fonts.css');
  const fontsCss = fs.readFileSync(fontsCssPath, 'utf8');
  const fontUrlRefs = new Set();
  for (const m of fontsCss.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
    const u = m[2].trim();
    if (/^(data:|https?:|\/\/)/.test(u)) continue;
    fontUrlRefs.add(u);
    const full = path.join(STAGE_DIR, 'fonts', u.split('?')[0].split('#')[0]);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      missing.push(`fonts/${u}`);
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing staged assets (${missing.length}):\n  ${missing.join('\n  ')}`);
  }

  // Zip contents of STAGE_DIR so index.html is at archive root
  fs.mkdirSync(path.dirname(OUT_ZIP), { recursive: true });
  fs.rmSync(OUT_ZIP, { force: true });
  execFileSync(
    'zip',
    ['-r', '-q', OUT_ZIP, '.', '-x', '*.DS_Store', '*__MACOSX*', '__MACOSX/*'],
    { cwd: STAGE_DIR, stdio: 'inherit' }
  );

  // Clean up stage directory
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });

  const stat = fs.statSync(OUT_ZIP);
  console.log(`Rewrote: ${imgCount} img, ${sfxCount} sfx, ${hrefCount} unlock link`);
  console.log(`Verified: ${htmlRefs.size} HTML asset refs, ${fontUrlRefs.size} font URL refs (0 missing)`);
  console.log(`Built: ${OUT_ZIP} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
}

main();
