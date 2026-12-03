/**
 * Convertit le contenu d'une zone éditable (DOM) vers le Markdown allégé de renderMarkdown.
 * Sous-ensemble géré : paragraphes, sauts de ligne, titres, listes à puces, gras, italique, liens.
 * Tout autre balisage (styles, spans, tableaux…) est aplati en texte : le Markdown stocké reste
 * donc dans le sous-ensemble sûr rendu par renderMarkdown.
 */

const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE']);

/** Titres : h3 → #, h4 → ##, h5 → ### (inverse de renderMarkdown) ; les autres niveaux deviennent ###. */
function headingPrefix(tag: string): string {
  return tag === 'H3' ? '# ' : tag === 'H4' ? '## ' : '### ';
}

function clean(text: string): string {
  return text.replace(/\u00a0/g, ' ');
}

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return clean(node.textContent ?? '');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (tag === 'BR') return '\n';
  const inner = Array.from(el.childNodes).map(inline).join('');
  if (!inner.trim()) return inner;
  const weight = el.style?.fontWeight;
  const bold = tag === 'STRONG' || tag === 'B' || weight === 'bold' || Number(weight) >= 600;
  const italic = tag === 'EM' || tag === 'I' || el.style?.fontStyle === 'italic';
  let out = inner;
  if (tag === 'A') {
    const href = el.getAttribute('href') ?? '';
    out = SAFE_URL.test(href) ? `[${inner}](${href})` : inner;
  }
  // Les marqueurs entourent le texte sans espaces de bord.
  const wrap = (marker: string) => {
    const lead = out.match(/^\s*/)?.[0] ?? '';
    const trail = out.match(/\s*$/)?.[0] ?? '';
    out = `${lead}${marker}${out.trim()}${marker}${trail}`;
  };
  if (italic && !(bold && tag === 'STRONG')) wrap('*');
  if (bold) wrap('**');
  return out;
}

function inlineChildren(el: Node): string {
  return Array.from(el.childNodes).map(inline).join('');
}

function trimLines(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

export function htmlToMarkdown(root: Node): string {
  const blocks: string[] = [];
  let pending: Node[] = []; // contenu en ligne directement sous la racine

  const flushPending = () => {
    if (!pending.length) return;
    const text = trimLines(pending.map(inline).join(''));
    if (text) blocks.push(text);
    pending = [];
  };

  const walk = (parent: Node) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE && BLOCKS.has((node as HTMLElement).tagName)) {
        flushPending();
        block(node as HTMLElement);
      } else {
        pending.push(node);
      }
    }
    flushPending();
  };

  const block = (el: HTMLElement) => {
    const tag = el.tagName;
    if (tag === 'UL' || tag === 'OL') {
      const items = Array.from(el.children)
        .filter((c) => c.tagName === 'LI')
        .map((li) => trimLines(inlineChildren(li)).replace(/\n+/g, ' '))
        .filter(Boolean)
        .map((t) => `- ${t}`);
      if (items.length) blocks.push(items.join('\n'));
      return;
    }
    if (/^H[1-6]$/.test(tag)) {
      const text = trimLines(inlineChildren(el)).replace(/\n+/g, ' ');
      if (text) blocks.push(headingPrefix(tag) + text);
      return;
    }
    // P, DIV, LI isolé, BLOCKQUOTE, PRE : s'il contient des blocs, on descend ; sinon texte.
    if (Array.from(el.children).some((c) => BLOCKS.has(c.tagName))) {
      walk(el);
      return;
    }
    const text = trimLines(inlineChildren(el));
    if (text) blocks.push(text);
  };

  walk(root);
  return blocks.join('\n\n');
}
