'use strict';
// Minimal Markdown renderer. All input is HTML-escaped first, so the output is safe to inject.
(function () {
  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function inline(text) {
    const codes = [];
    let s = text.replace(/`([^`]+)`/g, (_, code) => {
      codes.push(code);
      return `\u0000${codes.length - 1}\u0000`;
    });
    s = esc(s);
    s = s.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
    );
    s = s.replace(
      /(^|[\s(])(https?:\/\/[^\s<)]+)/g,
      '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>',
    );
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
  }

  const LIST_ITEM = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
  const FENCE = /^```/;
  const HEADING = /^(#{1,6})\s+(.*)$/;
  const RULE = /^(-{3,}|\*{3,})\s*$/;
  const TABLE_ROW = /^\s*\|.*\|\s*$/;
  const TABLE_SEPARATOR = /^\s*\|?[\s:|-]+\|[\s:|-]*$/;

  function splitCells(line) {
    return line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  }

  function startsBlock(lines, i) {
    const line = lines[i];
    return (
      FENCE.test(line) ||
      HEADING.test(line) ||
      RULE.test(line) ||
      /^>/.test(line) ||
      LIST_ITEM.test(line) ||
      (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]))
    );
  }

  function taskGlyph(text) {
    return text.replace(/^\[( |x|X)\]\s+/, (_, mark) => (mark === ' ' ? '☐ ' : '☑ '));
  }

  function renderList(items) {
    let html = '';
    const stack = [];
    for (const item of items) {
      const top = stack[stack.length - 1];
      if (!top || item.indent > top.indent) {
        html += `${item.ordered ? '<ol>' : '<ul>'}<li>`;
        stack.push({ indent: item.indent, ordered: item.ordered });
      } else {
        while (stack.length > 1 && item.indent < stack[stack.length - 1].indent) {
          html += `</li>${stack.pop().ordered ? '</ol>' : '</ul>'}`;
        }
        html += '</li><li>';
      }
      html += inline(taskGlyph(item.text));
    }
    while (stack.length) html += `</li>${stack.pop().ordered ? '</ol>' : '</ul>'}`;
    return html;
  }

  function render(markdown) {
    const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      if (FENCE.test(line)) {
        const buffer = [];
        i++;
        while (i < lines.length && !FENCE.test(lines[i])) buffer.push(lines[i++]);
        i++;
        out.push(`<pre><code>${esc(buffer.join('\n'))}</code></pre>`);
        continue;
      }
      const heading = HEADING.exec(line);
      if (heading) {
        out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`);
        i++;
        continue;
      }
      if (RULE.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }
      if (/^>/.test(line)) {
        const buffer = [];
        while (i < lines.length && /^>/.test(lines[i])) buffer.push(lines[i++].replace(/^>\s?/, ''));
        out.push(`<blockquote>${render(buffer.join('\n'))}</blockquote>`);
        continue;
      }
      if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
        const head = splitCells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(splitCells(lines[i++]));
        out.push(
          `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
            rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') +
            '</tbody></table>',
        );
        continue;
      }
      if (LIST_ITEM.test(line)) {
        const items = [];
        while (i < lines.length) {
          const match = LIST_ITEM.exec(lines[i]);
          if (match) {
            items.push({
              indent: match[1].replace(/\t/g, '    ').length,
              ordered: /\d/.test(match[2]),
              text: match[3],
            });
          } else if (items.length && /^\s{2,}\S/.test(lines[i])) {
            items[items.length - 1].text += ` ${lines[i].trim()}`;
          } else {
            break;
          }
          i++;
        }
        out.push(renderList(items));
        continue;
      }
      const buffer = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) buffer.push(lines[i++]);
      out.push(`<p>${inline(buffer.join(' '))}</p>`);
    }
    return out.join('\n');
  }

  window.renderMarkdown = render;
})();
