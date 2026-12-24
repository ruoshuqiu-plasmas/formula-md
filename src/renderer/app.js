const SESSION_KEY = 'formula-md-tab-session-v1';
const PALETTES = window.AppearanceSettings.palettes;
const DEFAULT_PALETTE = window.AppearanceSettings.defaults;

const state = {
  tabs: new Map(),
  activePath: null,
  mathCount: 0,
  view: null,
  cachedView: null,
  renderQueue: Promise.resolve(),
  highlightSource: null,
  highlightRows: null,
  lineWindow: null,
  lineHeight: 0,
  composing: false,
  navigation: [],
  switchId: 0,
  pendingExternal: new Map(),
  searchMarks: [],
  currentMark: -1,
  renderId: 0,
  editModePreference: localStorage.getItem('formula-md-mode') === 'editor',
  exportingPdf: false,
  previewTimer: null,
  persistTimer: null,
  highlightFrame: null,
  scrollSyncFrame: null,
  scrollSyncSource: null,
  scrollMapFrame: null,
  scrollAnchors: [],
  ignoredScroll: null,
  editorLineCount: 1,
  editorTab: null,
  imagesReady: Promise.resolve(),
  restoringPositions: false
};

const elements = {
  appearanceOverrides: document.querySelector('#appearanceOverrides'),
  insertImageButton: document.querySelector('#insertImageButton'),
  settingsButton: document.querySelector('#settingsButton'),
  settingsDialog: document.querySelector('#settingsDialog'),
  settingsTheme: document.querySelector('#settingsTheme'),
  settingsPalette: document.querySelector('#settingsPalette'),
  settingsOpacity: document.querySelector('#settingsOpacity'),
  opacityValue: document.querySelector('#opacityValue'),
  settingsRemote: document.querySelector('#settingsRemote'),
  colorSettings: document.querySelector('#colorSettings'),
  closeSettings: document.querySelector('#closeSettings'),
  resetColors: document.querySelector('#resetColors'),
  addTabButton: document.querySelector('#addTabButton'),
  backButton: document.querySelector('#backButton'),
  article: document.querySelector('#article'),
  contentScroller: document.querySelector('#contentScroller'),
  documentArea: document.querySelector('#documentArea'),
  documentTitle: document.querySelector('#documentTitle'),
  dropOverlay: document.querySelector('#dropOverlay'),
  engineStatus: document.querySelector('#engineStatus'),
  editorPanel: document.querySelector('#editorPanel'),
  editorPosition: document.querySelector('#editorPosition'),
  editModeButton: document.querySelector('#editModeButton'),
  editStatus: document.querySelector('#editStatus'),
  editStatusSeparator: document.querySelector('#editStatusSeparator'),
  formulaCount: document.querySelector('#formulaCount'),
  lineNumbers: document.querySelector('#lineNumbers'),
  modeControl: document.querySelector('#modeControl'),
  newButton: document.querySelector('#newButton'),
  openButton: document.querySelector('#openButton'),
  outline: document.querySelector('#outline'),
  outlineSection: document.querySelector('#outlineSection'),
  paletteSelect: document.querySelector('#paletteSelect'),
  pdfButton: document.querySelector('#pdfButton'),
  previewLabel: document.querySelector('.preview-label'),
  recentList: document.querySelector('#recentList'),
  recentSection: document.querySelector('#recentSection'),
  readModeButton: document.querySelector('#readModeButton'),
  renderStatus: document.querySelector('#renderStatus'),
  revealButton: document.querySelector('#revealButton'),
  saveButton: document.querySelector('#saveButton'),
  saveButtonText: document.querySelector('#saveButtonText'),
  searchControl: document.querySelector('#searchControl'),
  searchCount: document.querySelector('#searchCount'),
  searchInput: document.querySelector('#searchInput'),
  sourceEditor: document.querySelector('#sourceEditor'),
  sourceEditorStage: document.querySelector('#sourceEditorStage'),
  sourceHighlight: document.querySelector('#sourceHighlight'),
  statusBar: document.querySelector('#statusBar'),
  tabBar: document.querySelector('#tabBar'),
  tabList: document.querySelector('#tabList'),
  themeButton: document.querySelector('#themeButton'),
  welcome: document.querySelector('#welcome'),
  welcomeNewButton: document.querySelector('#welcomeNewButton'),
  welcomeOpenButton: document.querySelector('#welcomeOpenButton'),
  welcomeRecents: document.querySelector('#welcomeRecents'),
  wordCount: document.querySelector('#wordCount')
};

const markdown = window.markdownit({
  html: true,
  linkify: true,
  breaks: false,
  typographer: true,
  highlight(code, language) {
    if (language && window.hljs.getLanguage(language)) {
      return `<pre class="hljs"><code>${window.hljs.highlight(code, { language, ignoreIllegals: true }).value}</code></pre>`;
    }
    return `<pre class="hljs"><code>${window.MathProtector.escapeHtml(code)}</code></pre>`;
  }
});

const validateMarkdownLink = markdown.validateLink;
markdown.validateLink = (url) => /^file:/i.test(url) || /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|svg\+xml)[;,]/i.test(url) || validateMarkdownLink(url);
window.DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.tagName === 'IMG' && data.attrName === 'src' && /^(?:file:|[a-z]:(?:[\\/]|%5c|%2f))/i.test(data.attrValue)) data.forceKeepAttr = true;
});

markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index];
  const targetIndex = token.attrIndex('target');
  if (targetIndex < 0) token.attrPush(['target', '_blank']);
  else token.attrs[targetIndex][1] = '_blank';
  token.attrSet('rel', 'noopener noreferrer');
  return self.renderToken(tokens, index, options);
};

markdown.core.ruler.after('block', 'formula_md_source_map', (parseState) => {
  window.ScrollSync.annotateTokens(parseState.tokens, parseState.env.sourceLineMap);
});

const renderFence = markdown.renderer.rules.fence;
markdown.renderer.rules.fence = (tokens, index, options, env, self) => {
  const rendered = renderFence(tokens, index, options, env, self);
  const start = tokens[index].attrGet(window.ScrollSync.START_ATTRIBUTE);
  const end = tokens[index].attrGet(window.ScrollSync.END_ATTRIBUTE);
  if (start === null || end === null) return rendered;

  // The syntax highlighter returns its own <pre>, so markdown-it would
  // otherwise discard the attributes attached to a fenced-code token.
  return rendered.replace(
    /^<pre(?=[\s>])/,
    `<pre ${window.ScrollSync.START_ATTRIBUTE}="${start}" ${window.ScrollSync.END_ATTRIBUTE}="${end}"`
  );
};

function activeTab() {
  return state.activePath ? state.tabs.get(state.activePath) || null : null;
}

function emptyPosition() {
  return { top: 0, ratio: 0 };
}

function normalizePosition(value) {
  return {
    top: Number.isFinite(value?.top) ? Math.max(0, value.top) : 0,
    ratio: Number.isFinite(value?.ratio) ? Math.max(0, Math.min(1, value.ratio)) : 0
  };
}

function positionFor(element) {
  const maximum = Math.max(0, element.scrollHeight - element.clientHeight);
  return {
    top: Math.max(0, element.scrollTop),
    ratio: maximum > 0 ? Math.max(0, Math.min(1, element.scrollTop / maximum)) : 0
  };
}

function restorePosition(element, position) {
  const normalized = normalizePosition(position);
  const maximum = Math.max(0, element.scrollHeight - element.clientHeight);
  const top = normalized.top <= maximum ? normalized.top : normalized.ratio * maximum;
  element.scrollTop = Math.max(0, Math.min(maximum, top));
}

function sessionSnapshot() {
  const positions = {};
  for (const [filePath, tab] of state.tabs) {
    positions[filePath] = {
      preview: tab.previewPosition,
      editor: tab.editorPosition,
      selectionStart: tab.selectionStart,
      selectionEnd: tab.selectionEnd,
      isEditing: tab.isEditing
    };
  }
  return {
    version: 1,
    paths: [...state.tabs.keys()],
    activePath: state.activePath,
    positions
  };
}

function persistSession() {
  clearTimeout(state.persistTimer);
  state.persistTimer = null;
  localStorage.setItem(SESSION_KEY, JSON.stringify(sessionSnapshot()));
}

function schedulePersistSession() {
  clearTimeout(state.persistTimer);
  state.persistTimer = setTimeout(persistSession, 160);
}

function readStoredSession() {
  try {
    const stored = JSON.parse(localStorage.getItem(SESSION_KEY));
    if (!stored || !Array.isArray(stored.paths)) return null;
    return stored;
  } catch {
    return null;
  }
}

function createTab(documentData, restored = {}) {
  return {
    document: documentData,
    lastSavedContent: documentData.content,
    dirty: false,
    conflict: false,
    recovered: false,
    draftTimer: null,
    revision: 0,
    saving: false,
    isEditing: typeof restored.isEditing === 'boolean' ? restored.isEditing : state.editModePreference,
    previewPosition: normalizePosition(restored.preview),
    editorPosition: normalizePosition(restored.editor),
    selectionStart: Number.isInteger(restored.selectionStart) ? restored.selectionStart : 0,
    selectionEnd: Number.isInteger(restored.selectionEnd) ? restored.selectionEnd : 0
  };
}

function syncActiveTabFromView() {
  const tab = activeTab();
  if (!tab) return;
  // The input handler owns the text revision. A hidden textarea can be empty
  // and normalizes CRLF, so it must never be used as a document snapshot.
  tab.previewPosition = positionFor(elements.contentScroller);
  if (tab.isEditing && state.editorTab === tab) {
    tab.editorPosition = positionFor(elements.sourceEditor);
    tab.selectionStart = elements.sourceEditor.selectionStart;
    tab.selectionEnd = elements.sourceEditor.selectionEnd;
  }
  schedulePersistSession();
}

function anyDirtyTabs() {
  return [...state.tabs.values()].some((tab) => tab.dirty || tab.saving);
}

function updateWindowTitle() {
  const tab = activeTab();
  if (!tab) {
    document.title = 'Formula MD';
    return;
  }
  document.title = `${tab.dirty ? '● ' : ''}${tab.document.name} — Formula MD`;
}

function refreshDirtyUI() {
  const tab = activeTab();
  const dirty = Boolean(tab?.dirty);
  elements.saveButton.disabled = !dirty || Boolean(tab?.saving);
  elements.saveButtonText.textContent = tab?.saving ? '保存中…' : '保存';
  elements.editStatus.textContent = tab?.conflict ? '磁盘已改变' : tab?.recovered ? '恢复草稿' : dirty ? '未保存' : '已保存';
  elements.editStatus.classList.toggle('unsaved', dirty);
  elements.editStatus.classList.toggle('saved', !dirty);
  elements.documentTitle.classList.toggle('dirty', dirty);
  window.formulaMD.setDocumentEdited(anyDirtyTabs());
  updateWindowTitle();
  renderTabs();
  refreshNativeUI();
}

function setDirty(dirty) {
  const tab = activeTab();
  if (!tab) return;
  const changed = tab.dirty !== dirty;
  tab.dirty = dirty;
  if (dirty) scheduleDraft(tab, changed);
  else if (changed) updateDraft(tab);
  if (changed) refreshDirtyUI();
}

function renderTabs() {
  let layoutChanged = false;
  for (const item of [...elements.tabList.children]) {
    if (!state.tabs.has(item.dataset.path)) { item.remove(); layoutChanged = true; }
  }
  elements.tabBar.hidden = state.tabs.size === 0;

  let index = 0;
  for (const [filePath, tab] of state.tabs) {
    let item = tab.item;
    if (!item || item.dataset.path !== filePath) {
      layoutChanged = true;
      item = document.createElement('div');
      tab.item = item;
      item.className = 'document-tab';
      item.dataset.path = filePath;
      const activateButton = document.createElement('button');
      activateButton.type = 'button';
      activateButton.className = 'tab-activate';
      activateButton.setAttribute('role', 'tab');
      activateButton.setAttribute('aria-selected', String(filePath === state.activePath));
      activateButton.innerHTML = '<span class="tab-file-icon">MD</span><span class="tab-title"></span><span class="tab-dirty" aria-label="未保存"></span>';
      activateButton.querySelector('.tab-title').textContent = tab.document.name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '');
      activateButton.addEventListener('click', () => switchTab(filePath));

      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.className = 'tab-close';
      closeButton.title = `关闭 ${tab.document.name}`;
      closeButton.setAttribute('aria-label', `关闭 ${tab.document.name}`);
      closeButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>';
      closeButton.addEventListener('click', () => closeTab(filePath));

      item.addEventListener('auxclick', (event) => {
        if (event.button === 1) closeTab(filePath);
      });
      item.append(activateButton, closeButton);
      elements.tabList.insertBefore(item, elements.tabList.children[index] || null);
    }
    index++;
    const selected = filePath === state.activePath;
    if (item.classList.contains('active') !== selected || item.classList.contains('conflict') !== tab.conflict) layoutChanged = true;
    item.classList.toggle('active', selected);
    item.classList.toggle('dirty', tab.dirty);
    item.classList.toggle('conflict', tab.conflict);
    const status = tab.conflict ? '磁盘已改变' : tab.recovered ? '恢复草稿' : '';
    const label = tab.document.name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '');
    const title = status ? `${status} · ${label}` : label;
    const button = item.querySelector('.tab-activate');
    if (button.querySelector('.tab-title').textContent !== title) button.querySelector('.tab-title').textContent = title;
    button.setAttribute('aria-selected', String(selected));
    button.setAttribute('aria-label', `${title}${tab.dirty ? '，未保存' : ''}`);
    item.title = `${filePath}${status ? ' · ' + status : ''}${tab.recovered ? ' · ' + tab.recoveredAt : ''}`;
  }

  if (!layoutChanged) return;
  window.GlassEffects.syncChrome(true);
  requestAnimationFrame(() => {
    elements.tabList.querySelector('.document-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    window.GlassEffects.syncChrome();
  });
}

function slugify(value, used) {
  const base = value
    .toLowerCase()
    .trim()
    .replace(/<[^>]*>/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/[\s-]+/g, '-') || 'section';
  let slug = base;
  let suffix = 2;
  while (used.has(slug)) slug = `${base}-${suffix++}`;
  used.add(slug);
  return slug;
}

function scrollContentToElement(element, alignment = 'start') {
  if (!element) return;
  const scrollerRect = elements.contentScroller.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  let top = elements.contentScroller.scrollTop + elementRect.top - scrollerRect.top;
  if (alignment === 'center') top -= (elements.contentScroller.clientHeight - elementRect.height) / 2;
  else top -= 30;

  const maximum = Math.max(0, elements.contentScroller.scrollHeight - elements.contentScroller.clientHeight);
  elements.contentScroller.scrollTo({
    top: Math.max(0, Math.min(maximum, top)),
    behavior: currentAppearance?.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
  });
}

let headingObserver = null;
function observeHeadings(headings) {
  headingObserver?.disconnect();
  if (!headings.length) return;
  headingObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (!visible) return;
      elements.outline.querySelectorAll('.outline-item').forEach((item) => {
        item.classList.toggle('active', item.dataset.target === visible.target.id);
      });
    },
    { root: elements.contentScroller, rootMargin: '-72px 0px -72% 0px' }
  );
  headings.forEach((heading) => headingObserver.observe(heading));
}

function buildOutline() {
  const headings = [...elements.article.querySelectorAll('h1, h2, h3')];
  const used = new Set();
  elements.outline.replaceChildren();
  headings.forEach((heading) => {
    const id = slugify(heading.textContent, used);
    heading.id = id;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `outline-item level-${heading.tagName.slice(1)}`;
    button.textContent = heading.textContent;
    button.dataset.target = id;
    button.addEventListener('click', () => scrollContentToElement(heading));
    elements.outline.append(button);
  });
  elements.outlineSection.hidden = headings.length === 0;
  window.GlassEffects.syncChrome();
  observeHeadings(headings);
}

function addCodeCopyButtons() {
  elements.article.querySelectorAll('pre').forEach((pre) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-code';
    button.textContent = '复制';
    button.addEventListener('click', async () => {
      await navigator.clipboard.writeText(pre.querySelector('code')?.textContent || pre.textContent);
      button.textContent = '已复制';
      setTimeout(() => (button.textContent = '复制'), 1200);
    });
    pre.append(button);
  });
}

function countWords(content) {
  const withoutMarkup = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/[`*_>#\[\]()!-]/g, ' ');
  let count = 0;
  const chinese = /\p{Script=Han}/gu;
  const latin = /[\p{L}\p{N}]+/gu;
  while (chinese.test(withoutMarkup)) count++;
  while (latin.test(withoutMarkup)) count++;
  return count;
}

function updateLineNumbers() {
  let lineCount = 1;
  const source = elements.sourceEditor.value;
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) lineCount++;
  state.editorLineCount = lineCount;
  if (lineCount > 150) {
    const editor = elements.sourceEditor;
    const style = getComputedStyle(editor);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    state.lineHeight = editor.scrollHeight > editor.clientHeight
      ? (editor.scrollHeight - padding) / lineCount : parseFloat(style.lineHeight);
  } else state.lineHeight = 0;
  syncLineNumbers();
}

function syncLineNumbers() {
  const top = elements.sourceEditor.scrollTop;
  const height = state.lineHeight;
  const count = state.editorLineCount;
  const visible = height ? Math.ceil(elements.sourceEditor.clientHeight / height) : count;
  const first = height ? Math.max(0, (Math.floor(top / height / 25) - 1) * 25) : 0;
  const end = height ? Math.min(count, first + visible + 75) : count;
  if (state.lineWindow?.first !== first || state.lineWindow.end !== end) {
    state.lineWindow = { first, end };
    elements.lineNumbers.textContent = Array.from({ length: end - first }, (_, i) => first + i + 1).join('\n');
    mountHighlight();
  }
  elements.lineNumbers.style.transform = `translateY(${first * height - top}px)`;
}

function mountHighlight() {
  if (!state.highlightRows || !state.lineWindow) return;
  const { first, end } = state.lineWindow;
  const rows = state.highlightRows.slice(first, end);
  elements.sourceHighlight.innerHTML = rows.map((row) => `<span>${row}</span>`).join('\n');
}

function syncSourceHighlightScroll() {
  const offset = (state.lineWindow?.first || 0) * state.lineHeight;
  elements.sourceHighlight.style.transform = `translate(${-elements.sourceEditor.scrollLeft}px, ${offset - elements.sourceEditor.scrollTop}px)`;
}

function updateSourceHighlight() {
  if (state.highlightFrame !== null) cancelAnimationFrame(state.highlightFrame);
  state.highlightFrame = null;
  if (!activeTab()?.isEditing || state.composing) return;
  const source = elements.sourceEditor.value;
  if (state.highlightSource === source) return;
  const previous = state.highlightSource;
  state.highlightSource = source;
  const plain = source.length > 2 * 1024 * 1024 || state.editorLineCount > 100000;
  elements.sourceEditorStage.classList.toggle('plain-source', plain);
  if (plain) {
    state.highlightRows = null;
    elements.sourceHighlight.replaceChildren();
    return;
  }
  const change = window.Preview.changedLine(previous, source, state.highlightRows);
  if (change) {
    state.highlightRows[change.index] = change.next;
    const line = elements.sourceHighlight.children[change.index - state.lineWindow.first];
    if (line) line.textContent = change.next;
  } else {
    const highlighter = window.MarkdownSourceHighlighter;
    try {
      state.highlightRows = highlighter.splitHighlight(highlighter.highlight(source, window.hljs, window.MathProtector));
    } catch (error) {
      console.error('Markdown source highlighting failed:', error);
      state.highlightRows = source.split('\n').map(highlighter.escapeHtml);
    }
    mountHighlight();
  }
  syncSourceHighlightScroll();
}

function scheduleSourceHighlight() {
  if (state.highlightFrame !== null) return;
  state.highlightFrame = requestAnimationFrame(updateSourceHighlight);
}

function updateEditorDecorations(deferHighlight = false) {
  updateLineNumbers();
  if (deferHighlight) scheduleSourceHighlight();
  else updateSourceHighlight();
}

function updateEditorPosition() {
  if (!activeTab()?.isEditing || state.editorTab !== activeTab()) return;
  const cursor = elements.sourceEditor.selectionStart;
  const value = elements.sourceEditor.value;
  let lastBreak = -1;
  let line = 1;
  for (let next = value.indexOf('\n'); next >= 0 && next < cursor; next = value.indexOf('\n', next + 1)) {
    lastBreak = next;
    line++;
  }
  const column = cursor - lastBreak;
  elements.editorPosition.textContent = `第 ${line} 行，第 ${column} 列`;
  const tab = activeTab();
  if (tab) {
    tab.selectionStart = elements.sourceEditor.selectionStart;
    tab.selectionEnd = elements.sourceEditor.selectionEnd;
    schedulePersistSession();
  }
}

const SCROLL_SYNC_VIEWPORT_RATIO = 0.32;

function editorMetrics() {
  const styles = getComputedStyle(elements.sourceEditor);
  const fontSize = Number.parseFloat(styles.fontSize) || 12;
  return {
    lineHeight: Number.parseFloat(styles.lineHeight) || fontSize * 1.65,
    paddingTop: Number.parseFloat(styles.paddingTop) || 0,
    lineCount: state.editorLineCount
  };
}

function editorViewportOffset() {
  return elements.sourceEditor.clientHeight * SCROLL_SYNC_VIEWPORT_RATIO;
}

function previewViewportOffset() {
  const inset = elements.previewLabel.getBoundingClientRect().height;
  return inset + Math.max(0, elements.contentScroller.clientHeight - inset) * SCROLL_SYNC_VIEWPORT_RATIO;
}

function scrollContentOffset(rect, scrollerRect, edge) {
  return elements.contentScroller.scrollTop + rect[edge] - scrollerRect.top;
}

function rebuildScrollAnchors() {
  if (state.scrollMapFrame !== null) cancelAnimationFrame(state.scrollMapFrame);
  state.scrollMapFrame = null;
  if (!activeTab()?.isEditing || elements.article.hidden) {
    state.scrollAnchors = [];
    return;
  }

  const scrollerRect = elements.contentScroller.getBoundingClientRect();
  const articleRect = elements.article.getBoundingClientRect();
  const points = [];
  const selector = `[${window.ScrollSync.START_ATTRIBUTE}][${window.ScrollSync.END_ATTRIBUTE}]`;

  elements.article.querySelectorAll(selector).forEach((element) => {
    const start = Number.parseFloat(element.getAttribute(window.ScrollSync.START_ATTRIBUTE));
    const end = Number.parseFloat(element.getAttribute(window.ScrollSync.END_ATTRIBUTE));
    const rect = element.getBoundingClientRect();
    if (!Number.isFinite(start) || !Number.isFinite(end) || (rect.width === 0 && rect.height === 0)) return;
    points.push({ line: start, offset: scrollContentOffset(rect, scrollerRect, 'top'), kind: 'start' });
    points.push({ line: end, offset: scrollContentOffset(rect, scrollerRect, 'bottom'), kind: 'end' });
  });

  state.scrollAnchors = window.ScrollSync.createAnchorMap(
    points,
    editorMetrics().lineCount,
    scrollContentOffset(articleRect, scrollerRect, 'top'),
    scrollContentOffset(articleRect, scrollerRect, 'bottom')
  );
}

function scheduleScrollAnchorRebuild() {
  if (!activeTab()?.isEditing || state.scrollMapFrame !== null) return;
  state.scrollMapFrame = requestAnimationFrame(rebuildScrollAnchors);
}

function setSyncedScrollTop(element, top) {
  const maximum = Math.max(0, element.scrollHeight - element.clientHeight);
  const targetTop = Math.max(0, Math.min(maximum, top));
  if (Math.abs(element.scrollTop - targetTop) <= 0.5) return;
  state.ignoredScroll = { element, top: targetTop };
  element.scrollTop = targetTop;
}

function consumeSyncedScroll(element) {
  if (state.ignoredScroll?.element !== element) return false;
  const matches = Math.abs(element.scrollTop - state.ignoredScroll.top) <= 1;
  state.ignoredScroll = null;
  return matches;
}

function syncScrollPosition(source, target) {
  if (state.scrollAnchors.length < 2) rebuildScrollAnchors();
  const sourceMaximum = Math.max(0, source.scrollHeight - source.clientHeight);
  const targetMaximum = Math.max(0, target.scrollHeight - target.clientHeight);

  if (source.scrollTop <= 0.5 || sourceMaximum === 0) {
    setSyncedScrollTop(target, 0);
    return;
  }
  if (sourceMaximum - source.scrollTop <= 0.5) {
    setSyncedScrollTop(target, targetMaximum);
    return;
  }

  const metrics = editorMetrics();
  if (source === elements.sourceEditor) {
    const editorOffset = source.scrollTop + editorViewportOffset();
    const line = Math.max(
      0,
      Math.min(metrics.lineCount, (editorOffset - metrics.paddingTop) / metrics.lineHeight)
    );
    const previewOffset = window.ScrollSync.previewOffsetForLine(state.scrollAnchors, line);
    setSyncedScrollTop(target, previewOffset - previewViewportOffset());
    return;
  }

  const previewOffset = source.scrollTop + previewViewportOffset();
  const line = window.ScrollSync.sourceLineForOffset(state.scrollAnchors, previewOffset);
  const editorOffset = metrics.paddingTop + line * metrics.lineHeight;
  setSyncedScrollTop(target, editorOffset - editorViewportOffset());
}

function scheduleScrollSync(source) {
  const tab = activeTab();
  if (!tab?.isEditing || state.restoringPositions) return;
  state.scrollSyncSource = source;
  if (state.scrollSyncFrame !== null) return;
  state.scrollSyncFrame = requestAnimationFrame(() => {
    state.scrollSyncFrame = null;
    const activeSource = state.scrollSyncSource;
    state.scrollSyncSource = null;
    if (!activeTab()?.isEditing || !activeSource || state.restoringPositions) return;
    const target = activeSource === elements.sourceEditor ? elements.contentScroller : elements.sourceEditor;
    syncScrollPosition(activeSource, target);
  });
}

function setEditMode(editing, remember = true, syncOnShow = true) {
  const tab = activeTab();
  if (!tab || (remember && state.exportingPdf)) return;
  if (remember && tab.isEditing && !editing) syncActiveTabFromView();
  tab.isEditing = Boolean(editing);
  if (remember) {
    state.editModePreference = tab.isEditing;
    localStorage.setItem('formula-md-mode', tab.isEditing ? 'editor' : 'reader');
  }

  elements.documentArea.classList.toggle('editing', tab.isEditing);
  elements.editorPanel.hidden = !tab.isEditing;
  elements.saveButton.hidden = !tab.isEditing;
  elements.readModeButton.classList.toggle('active', !tab.isEditing);
  elements.editModeButton.classList.toggle('active', tab.isEditing);
  elements.readModeButton.setAttribute('aria-pressed', String(!tab.isEditing));
  elements.editModeButton.setAttribute('aria-pressed', String(tab.isEditing));
  window.GlassEffects.setMode(tab.isEditing);
  refreshNativeUI();
  elements.editStatus.hidden = !tab.isEditing;
  elements.editStatusSeparator.hidden = !tab.isEditing;

  if (tab.isEditing) {
    if (state.editorTab !== tab) {
      state.editorTab = tab;
      elements.sourceEditor.value = tab.document.content;
      elements.sourceEditor.setSelectionRange(tab.selectionStart, tab.selectionEnd);
    }
    updateEditorDecorations();
    updateEditorPosition();
    requestAnimationFrame(() => {
      if (activeTab() !== tab || !tab.isEditing) return;
      // Switching to the split layout changes preview wrapping and therefore
      // every visual anchor position. Measure after the new grid has laid out.
      rebuildScrollAnchors();
      elements.sourceEditor.focus({ preventScroll: true });
      if (syncOnShow) syncScrollPosition(elements.contentScroller, elements.sourceEditor);
    });
  } else {
    elements.sourceEditor.blur();
    state.highlightSource = state.highlightRows = null;
    elements.sourceHighlight.replaceChildren();
    state.lineWindow = null;
    elements.lineNumbers.replaceChildren();
  }
  refreshDirtyUI();
  schedulePersistSession();
}

function clearSearch(resetInput = false) {
  const parents = new Set();
  for (const mark of state.searchMarks) {
    if (mark.parentNode) parents.add(mark.parentNode);
    mark.replaceWith(document.createTextNode(mark.textContent));
  }
  for (const parent of parents) parent.normalize();
  state.searchMarks = [];
  state.currentMark = -1;
  elements.searchCount.textContent = '';
  if (resetInput) elements.searchInput.value = '';
}

function restoreTabPositions(tab, positions = null, options = {}) {
  const { restoreEditor = true, syncFromEditor = false } = options;
  const target = positions || {
    preview: tab.previewPosition,
    editor: tab.editorPosition,
    selectionStart: tab.selectionStart,
    selectionEnd: tab.selectionEnd
  };
  const renderId = state.renderId;
  state.restoringPositions = true;
  const apply = () => {
    const editorRestored = window.EditorState.restoreDocumentView({
      previewElement: elements.contentScroller,
      editorElement: elements.sourceEditor,
      target,
      restorePosition,
      restoreEditor: restoreEditor && tab.isEditing
    });
    if (syncFromEditor) syncScrollPosition(elements.sourceEditor, elements.contentScroller);
    if (tab.isEditing) {
      syncLineNumbers();
      syncSourceHighlightScroll();
      if (editorRestored) updateEditorPosition();
    }
  };

  // Apply once immediately after MathJax layout, then once more in the next
  // task for late font/layout updates. setTimeout also works while Electron is
  // backgrounded, where requestAnimationFrame may be paused.
  apply();
  setTimeout(() => {
    if (renderId !== state.renderId || activeTab() !== tab) return;
    apply();
    state.restoringPositions = false;
    tab.previewPosition = positionFor(elements.contentScroller);
    if (tab.isEditing) tab.editorPosition = positionFor(elements.sourceEditor);
    schedulePersistSession();
  }, 0);
}

function renderActiveTab(options = {}) {
  const tab = activeTab();
  if (!tab || tab.lazy || (state.exportingPdf && !options.exporting)) return Promise.resolve(false);
  clearTimeout(state.previewTimer);
  const id = ++state.renderId;
  const path = tab.document.path;
  const isCurrent = () => id === state.renderId && tab === activeTab() && path === state.activePath;
  if (!options.fromEditor) {
    state.restoringPositions = true;
    if (state.editorTab) elements.sourceEditor.value = '';
    state.editorTab = null;
    setEditMode(tab.isEditing, false, false);
  }
  // MathJax uses one shared document. Serialize asynchronous typesets and skip
  // superseded requests before parsing, even on A -> B -> A transitions.
  const task = state.renderQueue.then(() => isCurrent() && renderDocument(tab, options, isCurrent));
  state.renderQueue = task.catch((error) => {
    if (isCurrent()) {
      state.restoringPositions = false;
      elements.renderStatus.textContent = '排版失败';
      showToast(error.message || '排版失败');
    }
    console.error(error);
    return false;
  });
  return state.renderQueue;
}

function parseDocument(content) {
  const protectedSource = window.MathProtector.protectMath(content);
  const rendered = markdown.render(protectedSource.source, { sourceLineMap: protectedSource.lineMap });
  const sanitized = window.DOMPurify.sanitize(rendered, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['target', 'rel', 'class', window.ScrollSync.START_ATTRIBUTE, window.ScrollSync.END_ATTRIBUTE]
  });
  const template = document.createElement('template');
  template.innerHTML = window.MathProtector.restoreMath(sanitized, protectedSource.math);
  return { fragment: template.content, math: protectedSource.math };
}

async function renderDocument(tab, options, isCurrent) {
  const { fromEditor = false, positions = null, incremental = false, exporting = false } = options;
  const { path, content, name } = tab.document;
  const target = positions || {
    preview: { ...tab.previewPosition }, editor: { ...tab.editorPosition },
    selectionStart: tab.selectionStart, selectionEnd: tab.selectionEnd
  };
  clearSearch(true);
  const cached = state.cachedView?.path === path ? state.cachedView : null;
  if (cached) state.cachedView = null;
  const reuse = !fromEditor && cached && cached.shape.content === content &&
    cached.width === innerWidth && cached.editing === tab.isEditing;
  const parsed = reuse ? null : parseDocument(content);
  const shape = reuse ? cached.shape : window.Preview.describe(parsed.fragment, content, parsed.math);
  if (incremental && state.view?.path === path &&
      window.Preview.patch(elements.article, parsed.fragment, state.view.shape, shape, window.MathProtector)) {
    state.view.shape = shape;
    elements.wordCount.textContent = `${countWords(content).toLocaleString('zh-CN')} 字`;
    state.restoringPositions = false;
    rebuildScrollAnchors();
    if (tab.isEditing) syncScrollPosition(elements.sourceEditor, elements.contentScroller);
    return true;
  }

  state.restoringPositions = true;
  elements.renderStatus.innerHTML = '<span class="status-dot busy"></span>正在排版';
  elements.engineStatus.textContent = '正在排版';
  await window.MathJax.startup.promise;
  if (!isCurrent()) return false;
  const images = reuse ? null : await prepareArticleImages(parsed.fragment, path, exporting);
  if (!isCurrent()) return false;
  const last = state.view;
  state.view = null;
  const previous = state.tabs.get(last?.path);
  if (last && last.path !== path && previous && last.shape?.content === previous.document.content) {
    state.cachedView = window.Typesetting.detach(elements.article, last);
  }
  window.Typesetting.clear();
  state.mathCount = reuse ? cached.items.length : parsed.math.length;
  elements.article.hidden = false;
  elements.welcome.hidden = true;
  if (reuse) {
    window.Typesetting.attach(elements.article, cached);
    state.imagesReady = Promise.resolve();
  } else {
    elements.article.replaceChildren(parsed.fragment);
    state.imagesReady = images();
    addCodeCopyButtons();
  }
  buildOutline();

  let warning = false;
  try {
    if (!reuse) {
      window.Typesetting.resetInput();
      await window.MathJax.typesetPromise([elements.article]);
      if (!isCurrent()) return false;
      warning = window.Typesetting.diagnose(elements.article);
    }
    elements.renderStatus.innerHTML = warning
      ? '<span class="status-dot error"></span>排版完成，公式待检查'
      : '<span class="status-dot"></span>排版完成';
    elements.engineStatus.textContent = warning ? '请检查公式或未定义命令' : '引擎就绪';
  } catch (error) {
    console.error(error);
    if (!isCurrent()) return false;
    warning = true;
    elements.renderStatus.innerHTML = '<span class="status-dot error"></span>公式排版失败';
    elements.engineStatus.textContent = '存在公式错误';
    if (exporting) throw error;
  }

  state.view = { path, shape: warning ? null : shape, warning, width: innerWidth, editing: tab.isEditing };
  elements.documentTitle.textContent = name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '');
  elements.revealButton.textContent = path;
  elements.revealButton.hidden = false;
  elements.wordCount.textContent = `${countWords(content).toLocaleString('zh-CN')} 字`;
  elements.formulaCount.textContent = `${state.mathCount} 个公式`;
  elements.statusBar.hidden = false;
  elements.searchControl.hidden = false;
  elements.modeControl.hidden = false;
  elements.pdfButton.hidden = false;
  rebuildScrollAnchors();
  restoreTabPositions(tab, target, {
    restoreEditor: !fromEditor,
    syncFromEditor: fromEditor && tab.isEditing
  });
  refreshDirtyUI();
  return true;
}

function releaseArticle() {
  window.Typesetting.clear();
  if (window.MathJax.startup.document) window.Typesetting.resetInput();
  elements.article.replaceChildren();
  state.view = state.cachedView = null;
  state.mathCount = 0;
  state.imagesReady = Promise.resolve();
}

function ignoreMissingTab(filePath) {
  state.navigation = state.navigation.filter((item) => item.path !== filePath);
  elements.backButton.hidden = !state.navigation.length;
  if (state.cachedView?.path === filePath) state.cachedView = null;
}


function showWelcome() {
  state.activePath = null;
  state.renderId += 1;
  clearTimeout(state.previewTimer);
  clearSearch(true);
  headingObserver?.disconnect();
  headingObserver = null;
  cancelArticleImages();
  releaseArticle();
  // An already-running typeset may still settle after close.
  state.renderQueue = state.renderQueue.then(() => { if (!activeTab()) releaseArticle(); });
  state.highlightSource = state.highlightRows = null;
  state.lineWindow = null;
  state.composing = state.restoringPositions = false;
  elements.sourceEditorStage.classList.remove('composing', 'plain-source');
  state.editorTab = null;
  state.editorLineCount = 1;
  state.lineHeight = 0;
  elements.sourceEditor.value = '';
  elements.lineNumbers.replaceChildren();
  elements.revealButton.textContent = '';
  state.navigation = [];
  elements.backButton.hidden = true;
  elements.outline.replaceChildren();
  elements.outlineSection.hidden = true;
  elements.documentTitle.textContent = '未打开文档';
  elements.documentTitle.classList.remove('dirty');
  elements.revealButton.hidden = true;
  elements.modeControl.hidden = true;
  elements.pdfButton.hidden = true;
  elements.searchControl.hidden = true;
  elements.saveButton.hidden = true;
  elements.editorPanel.hidden = true;
  elements.documentArea.classList.remove('editing');
  if (state.highlightFrame !== null) cancelAnimationFrame(state.highlightFrame);
  state.highlightFrame = null;
  if (state.scrollMapFrame !== null) cancelAnimationFrame(state.scrollMapFrame);
  state.scrollMapFrame = null;
  state.scrollAnchors = [];
  state.ignoredScroll = null;
  if (state.scrollSyncFrame !== null) cancelAnimationFrame(state.scrollSyncFrame);
  state.scrollSyncSource = state.scrollSyncFrame = null;
  elements.sourceHighlight.textContent = '';
  elements.article.hidden = true;
  elements.welcome.hidden = false;
  elements.statusBar.hidden = true;
  renderTabs();
  updateWindowTitle();
  refreshNativeUI();
  window.formulaMD.setDocumentEdited(anyDirtyTabs());
  persistSession();
  loadRecents();
}

async function switchTab(filePath, saveCurrent = true) {
  const target = state.tabs.get(filePath);
  if (!target || state.exportingPdf) return;
  const request = ++state.switchId;
  if (target.lazy) {
    try {
      const doc = await window.formulaMD.openRecent(filePath);
      if (!state.tabs.has(filePath)) { window.formulaMD.stopWatching(filePath); return; }
      if (target.lazy) {
        target.document = doc;
        target.lastSavedContent = doc.content;
        target.lazy = false;
      }
      if (request !== state.switchId) return;
    } catch (error) {
      if (target.lazy) {
        state.tabs.delete(filePath);
        ignoreMissingTab(filePath);
        renderTabs();
        showToast(`无法恢复 ${target.document.name}，请检查文件路径和权限。`);
      }
      return;
    }
  }
  if (saveCurrent && state.activePath && state.activePath !== filePath) syncActiveTabFromView();
  if (state.activePath === filePath && saveCurrent) {
    renderTabs();
    return;
  }

  clearTimeout(state.previewTimer);
  if (state.scrollSyncFrame !== null) cancelAnimationFrame(state.scrollSyncFrame);
  state.scrollSyncFrame = null;
  state.scrollSyncSource = null;
  if (state.scrollMapFrame !== null) cancelAnimationFrame(state.scrollMapFrame);
  state.scrollMapFrame = null;
  state.scrollAnchors = [];
  state.ignoredScroll = null;
  state.restoringPositions = true;
  if (state.activePath !== filePath) {
    cancelArticleImages();
    state.composing = false;
    elements.sourceEditorStage.classList.remove('composing');
  }
  state.activePath = filePath;
  const maximumSelection = target.document.content.length;
  target.selectionStart = Math.min(target.selectionStart, maximumSelection);
  target.selectionEnd = Math.min(target.selectionEnd, maximumSelection);
  await renderActiveTab();
  persistSession();
}

async function openDocument(documentData, options = {}) {
  const { activate = true, restored = {}, editImmediately = false } = options;
  if (state.exportingPdf) {
    state.pendingExternal.set(documentData.path, () => openDocument(documentData, options));
    return;
  }
  let tab = state.tabs.get(documentData.path);
  const wasActive = state.activePath === documentData.path;
  const existingPositions = tab
    ? {
        preview: { ...tab.previewPosition },
        editor: { ...tab.editorPosition },
        selectionStart: tab.selectionStart,
        selectionEnd: tab.selectionEnd
      }
    : null;
  if (tab) {
    if (!tab.dirty) {
      tab.lazy = false;
      tab.document = documentData;
      tab.lastSavedContent = documentData.content;
      tab.conflict = false;
    } else if (documentData.version !== tab.document.version) tab.conflict = true;
  } else {
    tab = createTab(documentData, restored);
    if (editImmediately) tab.isEditing = true;
    state.tabs.set(documentData.path, tab);
  }

  if (!activate) renderTabs();
  if (activate) {
    if (wasActive && !tab.dirty) await renderActiveTab({ positions: existingPositions });
    else await switchTab(documentData.path);
    if (editImmediately) requestAnimationFrame(() => elements.sourceEditor.focus());
  }
  schedulePersistSession();
  return tab;
}

async function chooseFile() {
  try {
    const documentData = await window.formulaMD.chooseFile();
    if (documentData) await openDocument(documentData);
  } catch (error) {
    showToast(error.message || '无法打开文件');
  }
}

async function createFile() {
  try {
    const documentData = await window.formulaMD.createFile();
    if (documentData) await openDocument(documentData, { editImmediately: true });
  } catch (error) {
    showToast(error.message || '无法新建文档');
  }
}

async function openRecent(filePath) {
  try {
    await openDocument(await window.formulaMD.openRecent(filePath));
  } catch (error) {
    showToast(error.message || '无法打开最近文档');
    await loadRecents();
  }
}

async function loadRecents() {
  const recents = await window.formulaMD.getRecentFiles();
  elements.recentList.replaceChildren();
  elements.welcomeRecents.replaceChildren();
  elements.recentSection.hidden = recents.length === 0;

  recents.slice(0, 5).forEach((item) => {
    const sidebarButton = document.createElement('button');
    sidebarButton.type = 'button';
    sidebarButton.className = 'recent-item';
    sidebarButton.title = item.path;
    sidebarButton.innerHTML = '<span class="recent-icon">M↓</span><span></span>';
    sidebarButton.lastElementChild.textContent = item.name;
    sidebarButton.addEventListener('click', () => openRecent(item.path));
    elements.recentList.append(sidebarButton);

    if (!activeTab() && elements.welcomeRecents.childElementCount < 3) {
      const welcomeButton = document.createElement('button');
      welcomeButton.type = 'button';
      welcomeButton.className = 'welcome-recent';
      welcomeButton.textContent = item.name;
      welcomeButton.title = item.path;
      welcomeButton.addEventListener('click', () => openRecent(item.path));
      elements.welcomeRecents.append(welcomeButton);
    }
  });
  window.GlassEffects.syncChrome();
}

function showToast(message) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  document.body.append(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));
  setTimeout(() => {
    toast.classList.remove('visible');
    setTimeout(() => toast.remove(), 200);
  }, 2600);
}

function updateDraft(tab, discard = false) {
  clearTimeout(tab.draftTimer);
  tab.draftTimer = null;
  const { path, content, version } = tab.document;
  return window.formulaMD.updateDraft(path, tab.dirty && !discard ? { content, version } : null)
    .then(() => true, (error) => {
      showToast(`无法更新本机草稿，${error.message}`);
      return false;
    });
}

function scheduleDraft(tab, immediate = false) {
  if (immediate) updateDraft(tab);
  else if (!tab.draftTimer) tab.draftTimer = setTimeout(() => updateDraft(tab), 350);
}

async function saveTab(tab) {
  if (tab?.saving || state.exportingPdf) return false;
  if (!tab?.dirty) return true;
  const { path, version, content } = tab.document;
  tab.saving = true;
  refreshDirtyUI();
  try {
    const saved = await window.formulaMD.saveFile(path, content, version, tab.recovered);
    if (saved.canceled) {
      if (saved.conflict) tab.conflict = true;
      return false;
    }
    const copy = saved.path !== path;
    if (copy) {
      await updateDraft(tab, true);
      window.formulaMD.stopWatching(path);
      ignoreMissingTab(path);
      state.tabs = new Map([...state.tabs].map(([key, item]) => [key === path ? saved.path : key, item]));
      if (state.activePath === path) {
        state.activePath = saved.path;
        cancelArticleImages();
      }
      tab.item.remove();
      tab.item = null;
    }
    const result = window.EditorState.reconcileSavedDocument(saved, tab.document.content);
    Object.assign(tab, result, { conflict: false, recovered: false });
    if (!copy || tab.dirty) await updateDraft(tab);
    if (copy) {
      if (activeTab() === tab) await renderActiveTab({ fromEditor: true });
      loadRecents();
    }
    showToast(`${saved.name} 已保存${tab.dirty ? '，仍有新编辑未保存' : ''}`);
    return !tab.dirty;
  } catch (error) {
    showToast(error.message || '保存失败');
    return false;
  } finally {
    tab.saving = false;
    refreshDirtyUI();
    schedulePersistSession();
  }
}

async function saveDocument(closeAfter = false) {
  if (closeAfter) {
    for (const tab of [...state.tabs.values()]) {
      if (tab.dirty && !(await saveTab(tab))) return;
    }
    if (!anyDirtyTabs()) window.formulaMD.closeAfterSave();
    return;
  }
  const tab = activeTab();
  if (tab) await saveTab(tab);
}

function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

async function exportPdf() {
  const tab = activeTab();
  if (!tab) {
    showToast('请先打开一份文档');
    return;
  }
  if (state.exportingPdf || tab.saving || state.composing) return;

  const filePath = tab.document.path;
  syncActiveTabFromView();
  clearTimeout(state.previewTimer);
  state.exportingPdf = true;
  const revision = tab.revision;
  elements.sourceEditor.readOnly = true;
  refreshNativeUI();
  elements.pdfButton.disabled = true;

  try {
    const positions = {
      preview: positionFor(elements.contentScroller),
      editor: positionFor(elements.sourceEditor),
      selectionStart: elements.sourceEditor.selectionStart,
      selectionEnd: elements.sourceEditor.selectionEnd
    };
    if (!await renderActiveTab({ fromEditor: true, positions, exporting: true })) throw new Error('导出时文档已改变，请重试。');
    const exportRenderId = state.renderId;
    await state.imagesReady;
    if (exportRenderId !== state.renderId) throw new Error('导出期间文档内容已改变，请重试。');
    if (state.activePath !== filePath) throw new Error('导出期间活动文档已改变。');
    if (document.fonts?.ready) await document.fonts.ready;
    await nextPaint();
    if (exportRenderId !== state.renderId || revision !== tab.revision || activeTab() !== tab) {
      throw new Error('导出期间文档内容已改变，请重试。');
    }

    const documentTitle = tab.document.name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '');
    const result = await window.formulaMD.exportPdf(tab.document.path, documentTitle);
    if (!result.canceled) showToast(`${result.name} 已保存`);
  } catch (error) {
    showToast(error.message || 'PDF 保存失败');
  } finally {
    state.exportingPdf = false;
    elements.sourceEditor.readOnly = false;
    refreshNativeUI();
    elements.pdfButton.disabled = false;
    const pending = [...state.pendingExternal.values()];
    state.pendingExternal.clear();
    for (const apply of pending) await apply();
    if (activeTab() === tab && revision !== tab.revision) schedulePreview();
  }
}

async function closeTab(filePath = state.activePath) {
  const tab = state.tabs.get(filePath);
  if (!tab || tab.saving || state.exportingPdf) return;
  if (filePath === state.activePath) syncActiveTabFromView();
  if (tab.dirty) {
    const revision = tab.revision;
    const response = await window.formulaMD.confirmCloseTab(tab.document.name);
    if (response === 2 || revision !== tab.revision) return;
    if (response === 0 && !(await saveTab(tab))) return;
    if (response === 1 && !(await updateDraft(tab, true))) return;
    if (revision !== tab.revision) { scheduleDraft(tab, true); return; }
    filePath = tab.document.path;
  }

  clearTimeout(tab.draftTimer);
  ignoreMissingTab(filePath);
  for (const anchor of importAnchors) if (anchor.tab === tab) importAnchors.delete(anchor);
  const paths = [...state.tabs.keys()];
  const closingIndex = paths.indexOf(filePath);
  state.tabs.delete(filePath);
  window.formulaMD.stopWatching(filePath);

  if (filePath === state.activePath) {
    const remaining = [...state.tabs.keys()];
    const nextPath = remaining[Math.min(closingIndex, remaining.length - 1)];
    state.activePath = null;
    if (nextPath) await switchTab(nextPath, false);
    if (!activeTab()) await activateFirstAvailable();
  } else {
    refreshDirtyUI();
    persistSession();
  }
}

function switchRelativeTab(direction) {
  const paths = [...state.tabs.keys()];
  if (paths.length < 2) return;
  const currentIndex = Math.max(0, paths.indexOf(state.activePath));
  const nextIndex = (currentIndex + direction + paths.length) % paths.length;
  switchTab(paths[nextIndex]);
}

function schedulePreview() {
  clearTimeout(state.previewTimer);
  if (state.composing || state.exportingPdf) return;
  const filePath = state.activePath;
  const shape = state.view?.path === filePath && state.view.shape;
  const fast = shape && window.Preview.textChange(shape.content, activeTab().document.content);
  state.previewTimer = setTimeout(() => {
    const tab = activeTab();
    if (!tab || tab.document.path !== filePath) return;
    const positions = {
      preview: positionFor(elements.contentScroller),
      editor: positionFor(elements.sourceEditor),
      selectionStart: elements.sourceEditor.selectionStart,
      selectionEnd: elements.sourceEditor.selectionEnd
    };
    renderActiveTab({ fromEditor: true, positions, incremental: Boolean(fast) });
  }, fast ? 12 : 135);
}

function searchDocument(query) {
  if (state.exportingPdf) return;
  clearSearch();
  const needle = query.trim().toLocaleLowerCase('zh-CN');
  if (!needle) { refreshNativeUI(); return; }

  const walker = document.createTreeWalker(elements.article, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.textContent.trim() || node.parentElement.closest('script, style, mjx-container, .copy-code')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  nodes.forEach((node) => {
    const text = node.textContent;
    const lower = text.toLocaleLowerCase('zh-CN');
    let index = lower.indexOf(needle);
    if (index === -1) return;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    while (index !== -1) {
      fragment.append(document.createTextNode(text.slice(cursor, index)));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(index, index + needle.length);
      fragment.append(mark);
      state.searchMarks.push(mark);
      cursor = index + needle.length;
      index = lower.indexOf(needle, cursor);
    }
    fragment.append(document.createTextNode(text.slice(cursor)));
    node.replaceWith(fragment);
  });

  state.currentMark = state.searchMarks.length ? 0 : -1;
  updateSearchSelection();
}

function updateSearchSelection() {
  state.searchMarks.forEach((mark, index) => mark.classList.toggle('current', index === state.currentMark));
  elements.searchCount.textContent = state.searchMarks.length
    ? `${state.currentMark + 1}/${state.searchMarks.length}`
    : elements.searchInput.value.trim()
      ? '0/0'
      : '';
  refreshNativeUI();
  if (state.currentMark >= 0) scrollContentToElement(state.searchMarks[state.currentMark], 'center');
}

function moveSearch(direction) {
  if (!state.searchMarks.length) return;
  state.currentMark = (state.currentMark + direction + state.searchMarks.length) % state.searchMarks.length;
  updateSearchSelection();
}

async function activateFirstAvailable(preferred) {
  const paths = new Set([preferred, ...state.tabs.keys()]);
  for (const filePath of paths) {
    if (activeTab()) return;
    if (state.tabs.has(filePath)) await switchTab(filePath, false);
  }
  if (!activeTab()) showWelcome();
}

async function restoreSession() {
  const stored = readStoredSession();
  for (const path of stored?.paths || []) {
    if (typeof path !== 'string' || !path) continue;
    const tab = createTab({ path, name: path.split(/[\\/]/).pop(), content: '' }, stored.positions?.[path]);
    tab.lazy = true;
    state.tabs.set(path, tab);
  }
  const drafts = await window.formulaMD.recoverDrafts().catch((error) => {
    showToast(`草稿恢复失败，${error.message}`);
    return [];
  });
  for (const { path, name, content, version, conflict, time } of drafts) {
    const tab = createTab({ path, name, content, version }, stored?.positions?.[path]);
    Object.assign(tab, { recovered: true, dirty: true, isEditing: true, conflict, lastSavedContent: null });
    state.tabs.set(path, tab);
    tab.recoveredAt = new Date(time).toLocaleString('zh-CN');
  }
  if (drafts.length) {
    refreshDirtyUI();
    showToast(`已恢复 ${drafts.length} 份本机草稿，原件保持不变。`);
  }
  await activateFirstAvailable(stored?.activePath || drafts[0]?.path);
  await loadRecents();
}

function jumpToFragment(fragment) {
  const target = fragment && (elements.article.querySelector(`#${CSS.escape(fragment)}`) ||
    elements.article.querySelector(`#${CSS.escape(slugify(fragment, new Set()))}`));
  if (target) scrollContentToElement(target);
  else if (fragment) showToast('没有找到链接指定的位置。');
  else elements.contentScroller.scrollTop = 0;
}

async function followLink(href) {
  const source = activeTab();
  if (!source || !href || state.exportingPdf) return;
  if (/^(?:https?:|mailto:)/i.test(href)) return window.formulaMD.openExternal(href);
  const from = { path: source.document.path, position: positionFor(elements.contentScroller) };
  try {
    let fragment;
    if (href.startsWith('#')) fragment = decodeURIComponent(href.slice(1));
    else {
      const result = await window.formulaMD.openLink(from.path, href);
      if (activeTab() !== source) {
        if (!state.tabs.has(result.document.path)) window.formulaMD.stopWatching(result.document.path);
        return;
      }
      await openDocument(result.document);
      if (state.activePath !== result.document.path) return;
      fragment = result.fragment;
      await nextPaint();
      if (state.activePath !== result.document.path) return;
    }
    state.navigation.push(from);
    if (state.navigation.length > 40) state.navigation.shift();
    elements.backButton.hidden = false;
    jumpToFragment(fragment);
  } catch (error) { showToast(error.message || '无法打开文档链接。'); }
}

async function goBack() {
  if (!state.navigation.length || state.exportingPdf) return;
  const target = state.navigation.pop();
  elements.backButton.hidden = !state.navigation.length;
  await switchTab(target.path);
  await nextPaint();
  if (state.activePath === target.path) restorePosition(elements.contentScroller, target.position);
}

elements.backButton.addEventListener('click', goBack);
elements.newButton.addEventListener('click', createFile);
elements.openButton.addEventListener('click', chooseFile);
elements.addTabButton.addEventListener('click', chooseFile);
elements.welcomeNewButton.addEventListener('click', createFile);
elements.welcomeOpenButton.addEventListener('click', chooseFile);
elements.revealButton.addEventListener('click', () => {
  const tab = activeTab();
  if (tab) window.formulaMD.revealFile(tab.document.path);
});
elements.readModeButton.addEventListener('click', () => setEditMode(false));
elements.editModeButton.addEventListener('click', () => setEditMode(true));
elements.saveButton.addEventListener('click', () => saveDocument());
elements.pdfButton.addEventListener('click', exportPdf);
elements.themeButton.addEventListener('click', () => {
  const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(nextTheme);
});
elements.paletteSelect.addEventListener('change', () => {
  applyPalette(elements.paletteSelect.value);
});
elements.searchInput.addEventListener('input', () => searchDocument(elements.searchInput.value));
elements.searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    moveSearch(event.shiftKey ? -1 : 1);
  }
  if (event.key === 'Escape') {
    elements.searchInput.value = '';
    clearSearch();
    elements.searchInput.blur();
  }
});

elements.sourceEditor.addEventListener('input', () => {
  const tab = activeTab();
  if (!tab || state.editorTab !== tab) return;
  state.renderId++;
  tab.revision++;
  updateImportAnchors(tab, elements.sourceEditor.value);
  tab.document = { ...tab.document, content: elements.sourceEditor.value };
  updateEditorDecorations(true);
  updateEditorPosition();
  setDirty(tab.conflict || elements.sourceEditor.value !== tab.lastSavedContent);
  schedulePreview();
});
elements.sourceEditor.addEventListener('scroll', () => {
  if (activeTab()?.isEditing) syncLineNumbers();
  syncSourceHighlightScroll();
  const tab = activeTab();
  if (tab?.isEditing && !state.restoringPositions) tab.editorPosition = positionFor(elements.sourceEditor);
  schedulePersistSession();
  if (!consumeSyncedScroll(elements.sourceEditor)) scheduleScrollSync(elements.sourceEditor);
});
elements.contentScroller.addEventListener('scroll', () => {
  const tab = activeTab();
  if (tab && !state.restoringPositions) tab.previewPosition = positionFor(elements.contentScroller);
  schedulePersistSession();
  if (!consumeSyncedScroll(elements.contentScroller)) scheduleScrollSync(elements.contentScroller);
});
new ResizeObserver(() => {
  if (!activeTab()?.isEditing) return;
  updateLineNumbers();
  syncSourceHighlightScroll();
}).observe(elements.sourceEditorStage);
const articleResizeObserver = new ResizeObserver(scheduleScrollAnchorRebuild);
articleResizeObserver.observe(elements.article);
elements.sourceEditor.addEventListener('click', updateEditorPosition);
elements.sourceEditor.addEventListener('keyup', updateEditorPosition);
elements.sourceEditor.addEventListener('select', updateEditorPosition);
elements.sourceEditor.addEventListener('compositionstart', () => {
  clearTimeout(state.previewTimer);
  state.composing = true;
  elements.sourceEditorStage.classList.add('composing');
});
function finishComposition() {
  if (!state.composing) return;
  state.composing = false;
  elements.sourceEditorStage.classList.remove('composing');
  updateSourceHighlight();
  schedulePreview();
}
elements.sourceEditor.addEventListener('compositionend', finishComposition);
elements.sourceEditor.addEventListener('blur', finishComposition);
elements.sourceEditor.addEventListener('keydown', (event) => {
  if (event.isComposing || state.composing || state.exportingPdf) return;
  if (event.key === 'Tab' && !event.metaKey && !event.ctrlKey) {
    event.preventDefault();
    elements.sourceEditor.setRangeText(
      '  ',
      elements.sourceEditor.selectionStart,
      elements.sourceEditor.selectionEnd,
      'end'
    );
    elements.sourceEditor.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (event.key.toLowerCase() === 's' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (event.shiftKey) exportPdf();
    else saveDocument();
  }
});

elements.article.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  followLink(link.getAttribute('href'));
});

document.addEventListener('keydown', (event) => {
  if (event.altKey && event.key === 'ArrowLeft' && !event.isComposing && document.activeElement !== elements.sourceEditor) {
    event.preventDefault();
    goBack();
  }
  if (event.ctrlKey && event.key === 'Tab') {
    event.preventDefault();
    switchRelativeTab(event.shiftKey ? -1 : 1);
  }
});

let dragDepth = 0;
document.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth += 1;
  elements.dropOverlay.querySelector('strong').textContent = activeTab() ? '松开以打开文档或插入图片' : '松开以打开文档';
  elements.dropOverlay.classList.add('visible');
});
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('dragleave', () => {
  dragDepth -= 1;
  if (dragDepth <= 0) {
    dragDepth = 0;
    elements.dropOverlay.classList.remove('visible');
  }
});
document.addEventListener('drop', async (event) => {
  event.preventDefault();
  dragDepth = 0;
  elements.dropOverlay.classList.remove('visible');
  const files = [...event.dataTransfer.files];
  const imageFiles = files.filter((file) => /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(file.name));
  if (imageFiles.length) { await insertImages((filePath) => window.formulaMD.importImageFiles(filePath, imageFiles)); return; }
  const file = files[0];
  if (!file) return;
  try {
    await openDocument(await window.formulaMD.readFile(file));
  } catch (error) {
    showToast(error.message || '无法打开此文件');
  }
});

window.addEventListener('beforeunload', () => {
  for (const tab of state.tabs.values()) if (tab.draftTimer) updateDraft(tab);
  syncActiveTabFromView();
  persistSession();
});

window.formulaMD.onDocumentCreated((doc) => state.startup.then(() => openDocument(doc, { editImmediately: true })));
window.formulaMD.onDocumentOpened((doc) => state.startup.then(() => openDocument(doc)));

async function handleDiskChange(documentData) {
  const tab = state.tabs.get(documentData.path);
  if (!tab || tab.lazy || tab.document.version === documentData.version) return;
  if (state.exportingPdf) {
    state.pendingExternal.set(documentData.path, () => handleDiskChange(documentData));
    return;
  }
  if (tab.dirty || tab.saving) {
    tab.conflict = true;
    refreshDirtyUI();
    showToast(`${tab.document.name} 在外部发生变化，当前编辑已保留。`);
    return;
  }
  if (tab === activeTab()) syncActiveTabFromView();
  tab.document = documentData;
  tab.lastSavedContent = documentData.content;
  tab.conflict = false;
  if (state.cachedView?.path === documentData.path) state.cachedView = null;
  if (tab === activeTab()) {
    showToast('检测到文件更新，已重新排版');
    await renderActiveTab();
  }
}
window.formulaMD.onDocumentChanged(handleDiskChange);
window.formulaMD.onDocumentError((error) => {
  const tab = state.tabs.get(error?.path);
  if (tab) {
    tab.conflict = true;
    refreshDirtyUI();
  }
  showToast(typeof error === 'string' ? error : error?.message || '文档读取失败');
});
window.formulaMD.onDiscardRequested(async () => {
  const dirty = [...state.tabs.values()].filter((tab) => tab.dirty);
  if ([...state.tabs.values()].some((tab) => tab.saving)) return;
  const revisions = dirty.map((tab) => tab.revision);
  const cleared = await Promise.all(dirty.map((tab) => updateDraft(tab, true)));
  if (cleared.every(Boolean) && dirty.every((tab, i) => tab.revision === revisions[i]) &&
      ![...state.tabs.values()].some((tab) => tab.dirty && !dirty.includes(tab))) window.formulaMD.closeAfterSave();
  else for (const tab of dirty) if (tab.dirty) scheduleDraft(tab, true);
});
window.formulaMD.onFocusSearch(async () => {
  if (!activeTab()) return;
  if (await window.formulaMD.focusNativeSearch()) return;
  elements.searchInput.focus();
  elements.searchInput.select();
});
window.formulaMD.onSaveDocument(() => saveDocument());
window.formulaMD.onExportPdf(exportPdf);
window.formulaMD.onToggleEditor(() => {
  const tab = activeTab();
  if (tab) setEditMode(!tab.isEditing);
});
window.formulaMD.onCloseTab(() => closeTab());
window.formulaMD.onSwitchTab(switchRelativeTab);
window.formulaMD.onSaveRequested((closeAfter) => saveDocument(closeAfter));

setupSettings();
setupImageActions();
initializeTheme().catch((error) => showToast(error.message));
state.startup = restoreSession();
window.MathJax.startup.promise
  .then(() => {
    elements.engineStatus.textContent = '引擎就绪';
  })
  .catch(() => {
    elements.engineStatus.textContent = '引擎加载失败';
  });
