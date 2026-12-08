'use strict';

/**
 * @mapbox/node-pre-gyp@2.0.3 pipes Node streams into tar.extract(). tar 8
 * returns a promise and reads an `input` option instead, so that install
 * path throws "dest.on is not a function". The override in package.json
 * pins tar to 8.1.5 (no patched 7.x exists). This applies the install and
 * package call-site port from mapbox/node-pre-gyp#1032 until that release
 * ships. @vercel/nft only calls find(), which does not extract.
 */

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const packageDir = path.join(root, 'node_modules/@mapbox/node-pre-gyp');
const patchPath = path.join(__dirname, 'patches/mapbox-node-pre-gyp-2.0.3-tar8.patch');

function applyUnifiedDiff(original, diffText) {
  const originalLines = original.split('\n');
  const diffLines = diffText.split('\n');
  const out = [];
  let cursor = 0;

  for (let i = 0; i < diffLines.length; i++) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(diffLines[i]);
    if (!header) continue;

    const start = Number(header[1]) - 1;
    if (start < cursor) {
      throw new Error('overlapping hunk in node-pre-gyp patch');
    }
    out.push(...originalLines.slice(cursor, start));
    cursor = start;

    for (i += 1; i < diffLines.length; i++) {
      const line = diffLines[i];
      if (line.startsWith('@@')) {
        i -= 1;
        break;
      }
      if (line.startsWith('\\')) continue;
      const prefix = line[0];
      const body = line.slice(1);
      if (prefix === ' ') {
        if (originalLines[cursor] !== body) {
          throw new Error(
            `node-pre-gyp patch context mismatch at source line ${cursor + 1}: expected ${JSON.stringify(body)}, found ${JSON.stringify(originalLines[cursor])}`,
          );
        }
        out.push(originalLines[cursor]);
        cursor += 1;
      } else if (prefix === '-') {
        if (originalLines[cursor] !== body) {
          throw new Error(
            `node-pre-gyp patch removal mismatch at source line ${cursor + 1}: expected ${JSON.stringify(body)}, found ${JSON.stringify(originalLines[cursor])}`,
          );
        }
        cursor += 1;
      } else if (prefix === '+') {
        out.push(body);
      } else if (line === '') {
        // Last line of a diff that ended with a newline is empty after split.
        break;
      } else {
        throw new Error(`unexpected patch line: ${JSON.stringify(line)}`);
      }
    }
  }

  out.push(...originalLines.slice(cursor));
  const result = out.join('\n');
  return original.endsWith('\n') && !result.endsWith('\n') ? `${result}\n` : result;
}

function patchedFiles(diffText) {
  const chunks = diffText.split(/^--- /m).slice(1);
  return chunks.map((chunk) => {
    const [header, ...rest] = chunk.split('\n');
    const name = header.replace(/^a\//, '').trim();
    const plus = rest.findIndex((line) => line.startsWith('+++ '));
    const body = rest.slice(plus).join('\n');
    return { name, body: `--- ${header}\n${body.endsWith('\n') ? body : `${body}\n`}` };
  });
}

function main() {
  const pkgPath = path.join(packageDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return;

  const version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
  const installPath = path.join(packageDir, 'lib/install.js');
  const installSource = fs.readFileSync(installPath, 'utf8');
  if (installSource.includes('function extract(input, to, onEntry)')) return;

  if (version !== '2.0.3') {
    throw new Error(
      `@mapbox/node-pre-gyp@${version} still uses the tar 7 stream API. Update scripts/patches/mapbox-node-pre-gyp-2.0.3-tar8.patch before upgrading it.`,
    );
  }

  const diffText = fs.readFileSync(patchPath, 'utf8');
  for (const file of patchedFiles(diffText)) {
    const target = path.join(packageDir, file.name);
    const updated = applyUnifiedDiff(fs.readFileSync(target, 'utf8'), file.body);
    fs.writeFileSync(target, updated);
  }

  const after = fs.readFileSync(installPath, 'utf8');
  if (!after.includes('function extract(input, to, onEntry)')) {
    throw new Error('node-pre-gyp tar 8 patch did not apply');
  }
}

main();
