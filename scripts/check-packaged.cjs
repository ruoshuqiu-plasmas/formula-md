const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const dist = path.resolve(process.env.FORMULA_MD_QA_DIST || path.join(root, 'dist'));
const packed = process.platform === 'darwin'
  ? path.join(dist, `mac-${process.arch}/Formula MD.app/Contents/Resources/app.asar`)
  : path.join(dist, 'win-unpacked/resources/app.asar');
if (!fs.existsSync(packed)) throw new Error(`Packaged app not found: ${packed}`);
const asar = require(require.resolve('@electron/asar', { paths: [path.dirname(require.resolve('electron-builder'))] }));
assert.equal(JSON.parse(asar.extractFile(packed, 'package.json')).version, require('../package.json').version, 'Packaged version must match the release source');
const result = spawnSync(process.execPath, [path.join(root, 'scripts/run-appearance.cjs')], {
  stdio: 'inherit', env: { ...process.env, FORMULA_MD_APP_PATH: packed, FORMULA_MD_QA_LABEL: process.env.FORMULA_MD_QA_LABEL || `packaged-${process.platform}` }
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const executableCheck = spawnSync(process.execPath, [path.join(root, 'scripts/check-executable.cjs')], { stdio: 'inherit' });
if (executableCheck.error) throw executableCheck.error;
process.exit(executableCheck.status ?? 1);
