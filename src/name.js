import { BSC_MAINNET, networkByArea, networkByKey } from './config.js';

/**
 * Parse TapeOut DeWEB site identifiers:
 *   - "4246.0.tape", "4246.0", "tape://4246.0.tape/"       -> BSC, tokenId 4246, cpu 0
 *   - "1.2.344.tape", "1.2.344", "#1@2.344"                -> X Layer (area 2), tokenId 1, cpu 344
 *   - "1.3.5.tape", "#1@3.5"                               -> Base (area 3), tokenId 1, cpu 5
 *   - "https://4246-0.tapekit.org/"                        -> BSC, tokenId 4246, cpu 0
 *   - "https://1-2-344.tapekit.org/"                       -> X Layer, tokenId 1, cpu 344
 *   - "0x86DDaEF00401E3F10418398D67D7189fc458eA95"         -> direct container address (with optional --chain)
 */
export function parseSiteInput(raw, chainHint = null) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Empty site identifier');

  // Strip gateway URL wrapper (e.g., https://4246-0.tapekit.org/...)
  const gwMatch = s.match(/^https?:\/\/([0-9]+(?:-[0-9]+){1,2})\.[^/]+/i);
  if (gwMatch) {
    s = gwMatch[1].replace(/-/g, '.') + '.tape';
  }

  // Strip tape:// or web+tape:// scheme and trailing path/query (preserve leading #id@cpu syntax)
  s = s.replace(/^(?:web\+)?tape:\/\//i, '').trim();
  s = s.startsWith('#') ? s.split(/[/?]/)[0].trim() : s.split(/[/?#]/)[0].trim();

  // Direct container address
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) {
    const network = chainHint ? networkByKey(chainHint) : BSC_MAINNET;
    if (!network) throw new Error(`Unknown chain hint: ${chainHint}`);
    return {
      kind: 'container',
      container: s.toLowerCase(),
      network,
      canonicalName: s.toLowerCase(),
    };
  }

  // Hash syntax: #4246@0 or #1@2.344
  const hashMatch = s.match(/^#(\d+)@(\d+)(?:\.(\d+))?$/);
  if (hashMatch) {
    const tokenId = BigInt(hashMatch[1]);
    const hasArea = hashMatch[3] !== undefined;
    const area = hasArea ? Number(hashMatch[2]) : null;
    const cpu = BigInt(hasArea ? hashMatch[3] : hashMatch[2]);
    return buildNameResult(tokenId, area, cpu);
  }

  // Dot syntax: 4246.0(.tape) or 1.2.344(.tape)
  const clean = s.replace(/\.tape$/i, '');
  const parts = clean.split('.');
  if (parts.length === 2 && parts.every((p) => /^\d+$/.test(p))) {
    return buildNameResult(BigInt(parts[0]), null, BigInt(parts[1]));
  }
  if (parts.length === 3 && parts.every((p) => /^\d+$/.test(p))) {
    return buildNameResult(BigInt(parts[0]), Number(parts[1]), BigInt(parts[2]));
  }

  throw new Error(`Unsupported TapeOut site format: "${raw}"`);
}

function buildNameResult(tokenId, area, cpu) {
  const network = networkByArea(area);
  if (!network) throw new Error(`Unknown TapeOut chain area code: ${area}`);
  const canonicalName =
    area === null
      ? `${tokenId}.${cpu}.tape`
      : `${tokenId}.${area}.${cpu}.tape`;
  return {
    kind: 'name',
    tokenId,
    area,
    cpu,
    network,
    canonicalName,
  };
}
