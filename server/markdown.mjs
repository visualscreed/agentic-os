// Markdown für Berichte und Pläne: markdown-it ohne eingebettetes HTML (html: false), ohne Bilder, Links nur http(s)/mailto.
// Der Text läuft vorher durch den Text-Filter.
import MarkdownIt from 'markdown-it';

const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: false });
md.disable('image');
md.validateLink = (url) => /^(https?:|mailto:|#)/i.test(String(url).trim());
const standardLink = md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet('href') || '';
  if (!href.startsWith('#')) { tokens[idx].attrSet('target', '_blank'); tokens[idx].attrSet('rel', 'noopener noreferrer'); }
  return standardLink(tokens, idx, options, env, self);
};
// Tabellen bekommen eine scrollbare Hülle (wie im Entwurf)
md.renderer.rules.table_open = () => '<div class="tablewrap" tabindex="0" role="region" aria-label="Tabelle, seitlich scrollbar"><table>';
md.renderer.rules.table_close = () => '</table></div>';

export const MAX_MARKDOWN = 400 * 1024;

export function renderMarkdown(roh, text) {
  const gekuerzt = roh.length > MAX_MARKDOWN;
  const html = md.render(text.rein(gekuerzt ? roh.slice(0, MAX_MARKDOWN) : roh));
  return { html, gekuerzt };
}
