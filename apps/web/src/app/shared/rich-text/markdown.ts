/**
 * Rendu d'un sous-ensemble Markdown sûr (gras, italique, listes, liens, titres).
 *
 * Sécurité : tout le texte est d'abord échappé en HTML, puis seules des balises
 * d'une liste blanche sont générées. Aucun HTML saisi ne peut donc passer
 * (pas de <script>, pas d'attribut on*, pas de lien javascript:).
 * Compatibilité : un texte existant sans syntaxe Markdown est rendu tel quel,
 * avec ses sauts de ligne conservés.
 */

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(src: string): string {
  return src.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** Seuls les liens http(s) et mailto deviennent cliquables. */
const SAFE_URL = /^(https?:\/\/|mailto:)/i;

function renderInline(escaped: string): string {
  // Liens [texte](url) — l'URL est déjà échappée (les quotes sont neutralisées).
  let out = escaped.replace(
    /\[([^\]]*)\]\(([^)\s]+)\)/g,
    (_m, text: string, url: string) =>
      SAFE_URL.test(url)
        ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`
        : `${text} (${url})`,
  );
  // Gras **texte**
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italique *texte* (sans manger le second astérisque du gras)
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  // Italique _texte_
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  return out;
}

/** Convertit un texte (Markdown allégé) en HTML sûr. */
export function renderMarkdown(src: string | null | undefined): string {
  if (!src || !src.trim()) return '';
  const escaped = escapeHtml(src.trim());
  const out: string[] = [];
  for (const block of escaped.split(/\n{2,}/)) {
    const lines = block.split('\n');
    let para: string[] = [];
    const flush = () => {
      if (para.length) {
        out.push(`<p>${para.map(renderInline).join('<br>')}</p>`);
        para = [];
      }
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const heading = line.match(/^(#{1,3})\s+(.+)$/);
      if (heading) {
        flush();
        const level = Math.min(heading[1].length + 2, 5); // # → h3, ## → h4, ### → h5
        out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        flush();
        const items: string[] = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
          items.push(`<li>${renderInline(lines[i].replace(/^[-*]\s+/, ''))}</li>`);
          i++;
        }
        i--;
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }
      para.push(line);
    }
    flush();
  }
  return out.join('');
}
