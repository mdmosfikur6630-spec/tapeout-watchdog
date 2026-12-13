// Static "100% On-Chain" purity scanner matching TapeKit SPEC.md §8,
// extended with JS/inline-script literal URL detection so hidden fetch/WS calls
// are surfaced in watchdog audits.

const ATTR = /\b(?:src|href|action|poster|data|formaction|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const SRCSET = /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi;
const CSS_IMPORT = /@import\s+(?:"([^"]*)"|'([^']*)')/gi;
const META_REFRESH = /<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*content\s*=\s*["'][^"']*url=([^"'>\s]+)/gi;
const JS_URL_LITERAL = /(["'`])((?:https?|wss?):\/\/[^"'`\s<>\\]+)\1/gi;

// Ignore XML namespace URIs that are not network fetches
const IGNORED_PREFIXES = [
  'http://www.w3.org/',
  'https://www.w3.org/',
  'http://ns.adobe.com/',
];

export function isExternalUrl(url) {
  const u = String(url || '').trim();
  if (!u) return false;
  for (const p of IGNORED_PREFIXES) {
    if (u.toLowerCase().startsWith(p)) return false;
  }
  return /^(?:https?|wss?|ftp):\/\/[^\s/]+/i.test(u) || /^\/\/[^\s/]+/.test(u);
}

export function extractHost(url) {
  try {
    const normalized = url.startsWith('//') ? 'https:' + url : url;
    return new URL(normalized).host.toLowerCase();
  } catch {
    return url;
  }
}

function collectPattern(re, text, out, where) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    const val = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!val) continue;
    const candidates =
      re === SRCSET ? val.split(',').map((s) => s.trim().split(/\s+/)[0]) : [val];
    for (const c of candidates) {
      if (isExternalUrl(c)) {
        out.push({ url: c, host: extractHost(c), where });
      }
    }
  }
}

export function scanHtml(text) {
  const out = [];
  collectPattern(ATTR, text, out, 'html');
  collectPattern(SRCSET, text, out, 'html');
  collectPattern(CSS_URL, text, out, 'inline-css');
  collectPattern(CSS_IMPORT, text, out, 'inline-css');
  collectPattern(META_REFRESH, text, out, 'meta-refresh');
  const scriptBlocks = text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi);
  for (const b of scriptBlocks) {
    for (const hit of scanJs(b[1])) out.push(hit);
  }
  return dedupeHits(out);
}

export function scanCss(text) {
  const out = [];
  collectPattern(CSS_URL, text, out, 'css');
  collectPattern(CSS_IMPORT, text, out, 'css');
  return dedupeHits(out);
}

export function scanJs(text) {
  const out = [];
  JS_URL_LITERAL.lastIndex = 0;
  let m;
  while ((m = JS_URL_LITERAL.exec(text))) {
    const url = m[2].trim();
    if (isExternalUrl(url)) {
      out.push({ url, host: extractHost(url), where: 'js-literal' });
    }
  }
  return dedupeHits(out);
}

function dedupeHits(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = `${item.where}|${item.url}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function scanSitePurity(files) {
  const external = [];
  for (const f of files) {
    if (typeof f.text !== 'string') continue;
    const ct = String(f.contentType || '');
    const p = String(f.path || '');
    let hits = [];
    if (/html/i.test(ct) || /\.html?$/i.test(p)) {
      hits = scanHtml(f.text);
    } else if (/css/i.test(ct) || /\.css$/i.test(p)) {
      hits = scanCss(f.text);
    } else if (/javascript|ecmascript/i.test(ct) || /\.[cm]?js$/i.test(p)) {
      hits = scanJs(f.text);
    }
    for (const h of hits) external.push({ path: p, ...h });
  }

  const hosts = [...new Set(external.map((e) => e.host))].sort();
  const htmlCssHits = external.filter((e) => e.where !== 'js-literal');
  const jsHits = external.filter((e) => e.where === 'js-literal');

  return {
    specPure: htmlCssHits.length === 0,
    strictPure: external.length === 0,
    externalHosts: hosts,
    externalCount: external.length,
    htmlCssCount: htmlCssHits.length,
    jsLiteralCount: jsHits.length,
    external,
  };
}
