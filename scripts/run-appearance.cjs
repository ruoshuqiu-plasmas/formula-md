const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'formula-md-qa-'));
let exitCode = 0;
try {
  const reader = process.argv.includes('--reader');
  const scripts = [reader ? 'reader-v23.cjs' : 'appearance-v2.cjs'];
  if (!reader && process.env.FORMULA_MD_QA_HOLD !== '1') {
    if (process.platform === 'darwin' && process.env.FORMULA_MD_DISABLE_NATIVE !== '1') {
      scripts.push('glass-native.cjs', 'titlebar-native.cjs');
    }
    scripts.push('settings-startup.cjs');
  }
  for (const script of scripts) {
    const result = spawnSync(require('electron'), [path.resolve(__dirname, '../tests', script)], {
      stdio: 'inherit', env: { ...process.env, FORMULA_MD_QA_PROFILE: profile }
    });
    if (result.error) throw result.error;
    if (result.status !== 0) { exitCode = result.status || 1; break; }
  }
} finally {
  // Chromium may flush files until the process exits. Clean up from the parent.
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(exitCode);
