(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Preview = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const plain = /^[\p{L}\p{M}\p{N} ，。！？；：（）、]*$/u;

  function textChange(before, after) {
    if (typeof before !== 'string' || before === after) return null;
    let start = 0;
    let end = before.length;
    let nextEnd = after.length;
    while (start < end && start < nextEnd && before[start] === after[start]) start++;
    while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) {
      end--;
      nextEnd--;
    }
    const insert = after.slice(start, nextEnd);
    return plain.test(insert) && plain.test(before.slice(start, end)) ? { start, end, insert } : null;
  }

  function canReuse(content) {
    return content.length <= 256 * 1024 &&
      !/\\(?:begin|end|tag|label|(?:eq|auto|page)?ref|[a-zA-Z]*(?:command|environment|def)|let|require|Declare\w+|setcounter)\b|FORMULAMDPROTECTEDMATH|<[/!a-z]|!\[/i.test(content);
  }

  // Keep the sanitized pre-typesetting shape. Verify every top-level sibling
  // including whitespace, so a change in Markdown context cannot go unnoticed.
  function describe(fragment, content, math) {
    if (!canReuse(content) || fragment.childNodes.length > 2000 ||
        fragment.querySelector('img, picture, audio, video, source')) return null;
    const blocks = Array.from(fragment.childNodes, (node) => node.outerHTML ?? node.textContent);
    if (blocks.reduce((length, value) => length + value.length, 0) > 512 * 1024) return null;
    return { content, blocks, math };
  }

  function spans(text, protector) {
    const { source, math } = protector.protectMath(text);
    const parts = source.split(/FORMULAMDPROTECTEDMATH\d+ENDTOKEN/g);
    if (parts.length !== math.length + 1 || parts.some((part) => /[$\\]/.test(part))) return null;
    const result = [];
    parts.forEach((value, index) => {
      if (value) result.push({ text: value });
      if (index < math.length) result.push({ formula: math[index] });
    });
    return result;
  }

  function patch(article, fragment, previous, next, protector) {
    if (!previous || !next || !textChange(previous.content, next.content) ||
        previous.math.length !== next.math.length || previous.math.some((item, i) => item !== next.math[i]) ||
        previous.blocks.length !== next.blocks.length || article.childNodes.length !== next.blocks.length) return false;
    let changed = -1;
    for (let i = 0; i < next.blocks.length; i++) {
      if (previous.blocks[i] === next.blocks[i]) continue;
      if (changed !== -1) return false;
      changed = i;
    }
    if (changed < 0) return false;
    const old = article.childNodes[changed];
    const replacement = fragment.childNodes[changed];
    if (old.tagName !== 'P' || replacement.tagName !== 'P' || replacement.children.length ||
        !old.cloneNode(false).isEqualNode(replacement.cloneNode(false))) return false;
    const parts = spans(replacement.textContent, protector);
    if (!parts || parts.length !== old.childNodes.length) return false;
    let update;
    for (const [index, part] of parts.entries()) {
      const node = old.childNodes[index];
      if (part.formula) {
        if (node.localName !== 'mjx-container') return false;
      } else {
        if (node.nodeType !== 3) return false;
        if (part.text === node.data) continue;
        if (update || !textChange(node.data, part.text)) return false;
        update = { node, value: part.text };
      }
    }
    if (!update) return false;
    update.node.data = update.value;
    return true;
  }

  // Only a literal, unstyled line can be edited without rescanning highlight.js
  // state (e.g. a multi-line comment, a fence or protected math).
  function changedLine(before, after, rows) {
    const change = textChange(before, after);
    if (!change || !rows) return null;
    const start = change.start ? before.lastIndexOf('\n', change.start - 1) + 1 : 0;
    const end = before.indexOf('\n', change.end);
    const line = before.slice(start, end === -1 ? before.length : end);
    const next = line.slice(0, change.start - start) + change.insert + line.slice(change.end - start);
    if (!plain.test(line) || !plain.test(next) || !line.trim() || !next.trim() ||
        line.startsWith(' ') || next.startsWith(' ')) return null;
    const index = (before.slice(0, start).match(/\n/g) || []).length;
    if (rows[index] !== line || /^(?: {0,3})(?:\x60{3,}|~{3,})/m.test(before.slice(0, start))) return null;
    return { index, next };
  }

  return { textChange, canReuse, describe, patch, changedLine };
});
