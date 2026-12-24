// BrowserWindow driver for both trees. Instrument the shipped entry points
// without bypassing their input handling, timers, validation or rendering.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const profile = process.env.FORMULA_MD_QA_PROFILE;
const root = process.env.FORMULA_MD_APP_PATH;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex');
const quote = JSON.stringify;
assert.ok(profile && root);
app.setPath('userData', profile);
process.env.FORMULA_MD_QA_HIDDEN = '1';
fs.writeFileSync(path.join(profile, 'settings.json'), quote({
  version: 2, theme: 'light', palettes: { light: 'cloud-saas' }, chromeOpacity: 0.937, allowRemoteImages: false
}));
const long = path.join(profile, 'transport-266.md');
const short = path.join(profile, 'short.md');
const fixture = fs.readFileSync(path.resolve(__dirname, '../fixtures/transport-266.md'));
fs.writeFileSync(long, fixture);
fs.writeFileSync(short, '# 记录\n\n这里是一段对照文本。');
dialog.showMessageBox = async (_window, opts) => {
  assert.equal(opts.buttons[1], '不保存');
  return { response: 1 };
};

async function instrument() {
  await window.MathJax.startup.promise;
  await state.startup;
  await document.fonts.ready;
  while (!currentAppearance || document.visibilityState !== 'visible') await new Promise((r) => setTimeout(r, 20));
  const article = elements.article;
  const editor = elements.sourceEditor;
  const now = () => performance.now();
  let calls = 0;
  let mathMs = 0;
  const typeset = MathJax.typesetPromise;
  MathJax.typesetPromise = async (...args) => {
    const start = now();
    calls++;
    const result = await typeset(...args);
    mathMs += now() - start;
    return result;
  };
  async function measure(action) {
    calls = mathMs = 0;
    const start = now();
    await action();
    void article.offsetHeight;
    await document.fonts.ready;
    void article.offsetHeight;
    return { elapsed: now() - start, mathMs, calls };
  }
  const render = window.renderActiveTab;
  let complete;
  window.renderActiveTab = async (...args) => {
    const resolve = complete;
    if (!resolve) return render(...args);
    complete = null;
    resolve(await measure(() => render(...args)));
  };
  window.bench = {
    measure,
    info() {
      return {
        visible: document.visibilityState, width: article.offsetWidth, height: article.offsetHeight,
        nodes: article.querySelectorAll('*').length, source: editor.value.length,
        highlight: elements.sourceHighlight.textContent.length, lines: elements.lineNumbers.textContent.length,
        math: article.querySelectorAll('mjx-container').length,
        records: [...MathJax.startup.document.math].length,
        menu: MathJax.startup.document.menu?.menu?.store.store.length,
        mml: article.querySelectorAll('mjx-assistive-mml').length,
        errors: article.querySelectorAll('mjx-merror, [data-mjx-error]').length,
        outline: elements.outline.querySelectorAll('.outline-item').length,
        status: elements.renderStatus.textContent, tabs: state.tabs.size,
        cachedTabs: Number(Boolean(state.cachedView))
      };
    },
    rect() {
      const rect = article.querySelector('p').getBoundingClientRect();
      const crop = { x: Math.ceil(rect.x), y: Math.ceil(rect.y), width: Math.floor(rect.width) - 1, height: Math.floor(rect.height) - 1 };
      if (crop.y < 0 || crop.y + crop.height >= innerHeight) throw Error('The edited paragraph is not visible');
      return crop;
    },
    async edit(i) {
      const position = editor.value.indexOf('处理方法') + '处理方法'.length;
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(position, position + (i ? 1 : 0));
      const preview = new Promise((resolve) => { complete = resolve; });
      const first = article.querySelector('mjx-container');
      const originalLabel = elements.tabList.querySelector('.active');
      let trusted = false;
      editor.addEventListener('input', (event) => { trusted = event.isTrusted; }, { once: true });
      const start = now();
      if (!document.execCommand('insertText', false, String(i))) throw Error('Input was rejected');
      const inputMs = now() - start;
      const timing = await preview;
      if (!article.querySelector('p').textContent.includes('处理方法' + i)) throw Error('Stale preview');
      return { start, trusted, inputMs, previewMs: timing.elapsed, mathMs: timing.mathMs, calls: timing.calls,
        preservedMath: first === article.querySelector('mjx-container'),
        preservedLabel: originalLabel === elements.tabList.querySelector('.active') };
    },
    proof() {
      return {
        html: article.innerHTML.replace(/ ctxtmenu_counter="\d+"/g, '').replace(
          /(<mjx-container\b[^>]*?style=")font-size: \d+(?:\.\d+)?%; /g, '$1'),
        boxes: JSON.stringify(Array.from(article.querySelectorAll('mjx-container'), (node) => {
          const rect = node.getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height, getComputedStyle(node).fontSize];
        })),
        text: article.textContent,
        mml: Array.from(article.querySelectorAll('mjx-assistive-mml'), (node) => node.innerHTML).join('\n'),
        layout: JSON.stringify([...article.children].map((n) => [n.offsetLeft, n.offsetTop, n.offsetWidth, n.offsetHeight]))
      };
    }
  };
  return { viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, native: currentAppearance.nativeUI,
    theme: currentAppearance.theme, palette: currentAppearance.palette, opacity: currentAppearance.settings.chromeOpacity,
    remote: currentAppearance.settings.allowRemoteImages, mathjax: MathJax.version };
}

app.on('browser-window-created', (_event, win) => {
  const contents = win.webContents;
  contents.setBackgroundThrottling(false);
  const run = (code) => contents.executeJavaScript(code, true);
  const open = (file) => `window.formulaMD.openRecent(${quote(file)}).then(openDocument)`;
  const emit = async (phase, data = {}) => {
    const info = await run('bench.info()');
    assert.equal(info.visible, 'visible');
    assert.ok(win.isVisible());
    if (['read', 'back', 'edit', 'full'].includes(phase)) {
      assert.equal(info.math, 266, quote(info));
      assert.equal(info.mml, 266);
      assert.equal(info.records, 266);
      assert.equal(info.errors, 0);
      assert.equal(info.outline, 21);
    }
    const processes = app.getAppMetrics().map(({ pid, type }) => ({ pid, type }));
    console.log('FMD:' + quote({ phase, ...info, ...data, processes }));
  };
  let previous;
  const raw = [];
  const proof = async () => {
    const diagnostics = await run(`({
      html: elements.article.innerHTML.replace(/ ctxtmenu_counter="[0-9]+"/g, ''),
      scales: [...new Set(Array.from(elements.article.querySelectorAll('mjx-container'), n => n.style.fontSize))],
      computed: [...new Set(Array.from(elements.article.querySelectorAll('mjx-container'), n => getComputedStyle(n).fontSize))]
    })`);
    raw.push({ ...diagnostics, html: fingerprint(diagnostics.html) });
    const data = await run('bench.proof()');
    if (previous && previous !== data.html) {
      let i = 0;
      while (previous[i] === data.html[i]) i++;
      console.error('First HTML difference', i, previous.slice(i - 70, i + 130), data.html.slice(i - 70, i + 130));
    }
    previous = data.html;
    const region = await run(`(() => {
      const r = elements.article.getBoundingClientRect();
      return { x: Math.ceil(r.x), y: Math.ceil(r.y), width: Math.floor(r.width) - 1, height: Math.floor(innerHeight - r.y - 60) };
    })()`);
    data.visiblePixels = (await contents.capturePage(region)).toBitmap();
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, fingerprint(value)]));
  };
  contents.on('console-message', (details) => { if (details.level === 'error') console.error(details.message); });
  contents.once('did-finish-load', async () => {
    try {
      win.setIgnoreMouseEvents(true);
      win.showInactive();
      const setup = await run(`(${instrument.toString()})()`);
      await emit('ready', { ...setup, electron: process.versions.electron, fixture: fingerprint(fixture),
        v8Flags: app.commandLine.getSwitchValue('js-flags') });
      await pause(450);
      await emit('empty');
      await pause(130);
      const first = await run(`bench.measure(() => ${open(long)})`);
      await pause(450);
      await emit('read', { first });
      await pause(130);
      await run(open(short) + '.then(() => true)');
      const back = [];
      for (let i = 0; i < 3; i++) {
        await pause(65);
        back.push(await run(`bench.measure(() => switchTab(${quote(long)}))`));
        await pause(65);
        if (i < 2) await run(`switchTab(${quote(short)})`);
      }
      await pause(385);
      await emit('back', { back });
      await pause(130);
      await run('setEditMode(true)');
      await pause(350);
      const edits = [];
      for (let i = 0; i < 4; i++) {
        const rect = await run('bench.rect()');
        const capture = async () => fingerprint((await contents.capturePage(rect)).toBitmap());
        const before = await capture();
        const edit = await run(`bench.edit(${i})`);
        let after = before;
        for (let n = 0; n < 10 && before === after; n++) after = await capture();
        edit.visibleMs = await run('performance.now()') - edit.start;
        delete edit.start;
        assert.ok(edit.trusted);
        assert.notEqual(after, before, 'No visible pixel change');
        await pause(70);
        assert.equal(after, await capture(), 'First changed paragraph differs from the settled frame');
        edits.push({ ...edit, rect, before, after });
      }
      await pause(380);
      await emit('edit', { edits });
      await pause(4550);
      await emit('editIdle');
      await pause(130);
      const partial = await proof();
      const edited = await run('elements.sourceEditor.value');
      await run(`closeTab(${quote(short)})`);
      await run('closeTab()');
      await pause(450);
      await emit('closed');
      await pause(4550);
      await emit('idle');
      // No extra full typeset or forced GC before measuring close and idle.
      const comparison = path.join(profile, 'comparison.md');
      fs.writeFileSync(comparison, edited);
      await run(open(comparison) + '.then(() => true)');
      await pause(100);
      await run('renderActiveTab({ fromEditor: true })');
      await run('document.fonts.ready.then(() => true)');
      await pause(250);
      const full = await proof();
      await emit('full', { raw, partial, full, matched: quote(partial) === quote(full) });
      assert.deepEqual(partial, full);
      win.destroy();
      app.exit(0);
    } catch (error) { console.error(error); app.exit(1); }
  });
});
setTimeout(() => { console.error('Benchmark timed out'); app.exit(2); }, 45000);
require(path.join(root, 'src/main.js'));
