(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MathProtector = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const TOKEN_PREFIX = 'FORMULAMDPROTECTEDMATH';

  function isEscaped(source, index) {
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor -= 1) slashes += 1;
    return slashes % 2 === 1;
  }

  function findClosing(source, start, close, sameLine) {
    let cursor = start;
    while (cursor < source.length) {
      if (sameLine && source[cursor] === '\n') return -1;
      if (source.startsWith(close, cursor) && !isEscaped(source, cursor)) return cursor;
      cursor += 1;
    }
    return -1;
  }

  function countRun(source, start, character) {
    let length = 0;
    while (source[start + length] === character) length += 1;
    return length;
  }

  function countNewlines(value) {
    let count = 0;
    let index = value.indexOf('\n');
    while (index !== -1) {
      count += 1;
      index = value.indexOf('\n', index + 1);
    }
    return count;
  }

  function buildSourceLineMap(source, protectedSource, math) {
    const lineMap = [0];
    let sourceCursor = 0;
    let protectedCursor = 0;
    let sourceLine = 0;
    let mathIndex = 0;
    let token = math.length ? `${TOKEN_PREFIX}0ENDTOKEN` : null;
    let mathSource = math[0];

    while (protectedCursor < protectedSource.length) {
      if (
        token &&
        protectedSource.startsWith(token, protectedCursor) &&
        source.startsWith(mathSource, sourceCursor)
      ) {
        sourceLine += countNewlines(mathSource);
        sourceCursor += mathSource.length;
        protectedCursor += token.length;
        mathIndex += 1;
        token = mathIndex < math.length ? `${TOKEN_PREFIX}${mathIndex}ENDTOKEN` : null;
        mathSource = math[mathIndex];
        continue;
      }

      if (protectedSource[protectedCursor] === '\n') {
        sourceLine += 1;
        lineMap.push(sourceLine);
      }
      sourceCursor += 1;
      protectedCursor += 1;
    }

    // Markdown-it uses an exclusive line boundary for token.map[1]. This
    // final entry also covers protected multiline formulas at end-of-file.
    lineMap.push(countNewlines(source) + 1);
    return lineMap;
  }

  function protectMath(source) {
    const math = [];
    let output = '';
    let cursor = 0;
    let fence = null;
    let lineStart = true;

    const save = (value) => {
      const token = `${TOKEN_PREFIX}${math.length}ENDTOKEN`;
      math.push(value);
      output += token;
    };

    while (cursor < source.length) {
      const character = source[cursor];

      if (lineStart) {
        const fenceMatch = source.slice(cursor).match(/^( {0,3})(`{3,}|~{3,})([^\n]*)/);
        if (fenceMatch) {
          const marker = fenceMatch[2][0];
          const length = fenceMatch[2].length;
          const isOpeningFence = !fence;
          const isClosingFence =
            fence && fence.marker === marker && length >= fence.length && /^\s*$/.test(fenceMatch[3]);

          if (isOpeningFence || isClosingFence) {
            fence = isOpeningFence ? { marker, length } : null;
            const lineEnd = source.indexOf('\n', cursor);
            if (lineEnd === -1) {
              output += source.slice(cursor);
              cursor = source.length;
            } else {
              output += source.slice(cursor, lineEnd + 1);
              cursor = lineEnd + 1;
              lineStart = true;
            }
            continue;
          }
        }
      }

      if (character === '\n') {
        output += character;
        cursor += 1;
        lineStart = true;
        continue;
      }

      if (lineStart && character !== ' ' && character !== '\t') lineStart = false;

      if (fence) {
        output += character;
        cursor += 1;
        continue;
      }

      if (character === '`') {
        const runLength = countRun(source, cursor, '`');
        const delimiter = '`'.repeat(runLength);
        const closing = source.indexOf(delimiter, cursor + runLength);
        if (closing !== -1) {
          output += source.slice(cursor, closing + runLength);
          cursor = closing + runLength;
          continue;
        }
      }

      let close = null;
      let sameLine = false;
      let environmentEnd = null;

      if (source.startsWith('$$', cursor) && !isEscaped(source, cursor)) {
        close = '$$';
      } else if (source.startsWith('\\[', cursor) && !isEscaped(source, cursor)) {
        close = '\\]';
      } else if (source.startsWith('\\(', cursor) && !isEscaped(source, cursor)) {
        close = '\\)';
        sameLine = true;
      } else if (source.startsWith('\\begin{', cursor) && !isEscaped(source, cursor)) {
        const match = source.slice(cursor).match(/^\\begin\{([a-zA-Z*]+)\}/);
        if (match) environmentEnd = `\\end{${match[1]}}`;
      } else if (character === '$' && !isEscaped(source, cursor)) {
        const next = source[cursor + 1];
        if (next && !/\s|\$/.test(next)) {
          close = '$';
          sameLine = true;
        }
      }

      if (environmentEnd) {
        const closing = findClosing(source, cursor + 1, environmentEnd, false);
        if (closing !== -1) {
          const end = closing + environmentEnd.length;
          save(source.slice(cursor, end));
          cursor = end;
          continue;
        }
      } else if (close) {
        const closing = findClosing(source, cursor + close.length, close, sameLine);
        const validInlineClose = close !== '$' || (closing !== -1 && !/\s/.test(source[closing - 1]));
        if (closing !== -1 && validInlineClose) {
          const end = closing + close.length;
          save(source.slice(cursor, end));
          cursor = end;
          continue;
        }
      }

      output += character;
      cursor += 1;
    }

    return { source: output, math, lineMap: buildSourceLineMap(source, output, math) };
  }

  function escapeHtml(value) {
    return value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function restoreMath(html, math) {
    // One pass, so a literal token inside the restored TeX is never expanded again.
    return html.replace(/FORMULAMDPROTECTEDMATH(0|[1-9]\d*)ENDTOKEN/g, (token, index) =>
      typeof math[index] === 'string' ? escapeHtml(math[index]) : token);
  }

  return { protectMath, restoreMath, escapeHtml };
});
