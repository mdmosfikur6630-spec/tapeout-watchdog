// Pure snapshot diffing & alert generation engine:
// Detects container NFT ownership transfers, SiteRegistry file mutations,
// SPEC.md §8 purity regressions, and ERC-1967 proxy drift.

export function unifiedLineDiff(oldText = '', newText = '', context = 2) {
  const a = String(oldText).split(/\r?\n/);
  const b = String(newText).split(/\r?\n/);

  if (a.length * b.length > 4_000_000) {
    return [
      `--- previous (${a.length} lines, ${oldText.length} chars)`,
      `+++ current (${b.length} lines, ${newText.length} chars)`,
      `@@ summary @@ File too large for full LCS line diff; SHA-256 changed.`,
    ].join('\n');
  }

  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: ' ', line: a[i], aLine: i + 1, bLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', line: a[i], aLine: i + 1 });
      i++;
    } else {
      ops.push({ type: '+', line: b[j], bLine: j + 1 });
      j++;
    }
  }
  while (i < m) ops.push({ type: '-', line: a[i], aLine: ++i });
  while (j < n) ops.push({ type: '+', line: b[j], bLine: ++j });

  const changedIdx = [];
  ops.forEach((op, idx) => {
    if (op.type !== ' ') changedIdx.push(idx);
  });
  if (changedIdx.length === 0) return '';

  const keep = new Set();
  for (const idx of changedIdx) {
    for (let k = Math.max(0, idx - context); k <= Math.min(ops.length - 1, idx + context); k++) {
      keep.add(k);
    }
  }

  const out = [];
  let prevIdx = -2;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!keep.has(idx)) continue;
    if (idx > prevIdx + 1) out.push('@@ ... @@');
    out.push(`${ops[idx].type}${ops[idx].line}`);
    prevIdx = idx;
  }
  return out.join('\n');
}

export function diffSnapshots(prev, curr) {
  if (!prev) {
    return {
      isInitial: true,
      hasChanges: false,
      alerts: [],
      added: [],
      removed: [],
      modified: [],
      ownershipChanged: false,
      purityRegressed: false,
    };
  }

  const alerts = [];

  const ownershipChanged =
    Boolean(prev.owner && curr.owner) &&
    prev.owner.toLowerCase() !== curr.owner.toLowerCase();
  if (ownershipChanged) {
    alerts.push({
      severity: 'CRITICAL',
      kind: 'OWNERSHIP_TRANSFER',
      site: curr.canonicalName,
      chain: curr.network,
      capturedAt: curr.capturedAt,
      message: `Container NFT owner changed from ${prev.owner} to ${curr.owner}`,
      details: { previousOwner: prev.owner, currentOwner: curr.owner },
    });
  }

  if (curr.proxyCheck && !curr.proxyCheck.ok) {
    alerts.push({
      severity: 'CRITICAL',
      kind: 'PROXY_IMPL_MISMATCH',
      site: curr.canonicalName,
      chain: curr.network,
      capturedAt: curr.capturedAt,
      message: `Pinned SiteRegistry/DomainBinding implementation mismatch detected`,
      details: curr.proxyCheck,
    });
  }

  const prevFiles = new Map((prev.files || []).map((f) => [f.path, f]));
  const currFiles = new Map((curr.files || []).map((f) => [f.path, f]));

  const added = [];
  const removed = [];
  const modified = [];

  for (const [path, f] of currFiles) {
    if (!prevFiles.has(path)) {
      added.push({ path, size: f.size, sha256: f.sha256, contentType: f.contentType });
    } else {
      const oldF = prevFiles.get(path);
      if (oldF.sha256 !== f.sha256 || oldF.size !== f.size) {
        const patch =
          typeof oldF.text === 'string' && typeof f.text === 'string'
            ? unifiedLineDiff(oldF.text, f.text)
            : null;
        modified.push({
          path,
          oldSize: oldF.size,
          newSize: f.size,
          sizeDelta: f.size - oldF.size,
          oldSha256: oldF.sha256,
          newSha256: f.sha256,
          patch,
        });
      }
    }
  }

  for (const [path, f] of prevFiles) {
    if (!currFiles.has(path)) {
      removed.push({ path, size: f.size, sha256: f.sha256 });
    }
  }

  if (added.length || removed.length || modified.length) {
    const touchesExecutable = [...added, ...modified].some((f) =>
      /\.(html?|m?js|cjs)$/i.test(f.path)
    );
    alerts.push({
      severity: touchesExecutable ? 'HIGH' : 'MEDIUM',
      kind: 'SITE_CONTENT_MUTATED',
      site: curr.canonicalName,
      chain: curr.network,
      capturedAt: curr.capturedAt,
      message: `SiteRegistry mutated: +${added.length} added, ~${modified.length} modified, -${removed.length} removed`,
      details: {
        added: added.map((x) => x.path),
        modified: modified.map((x) => x.path),
        removed: removed.map((x) => x.path),
      },
    });
  }

  const prevHosts = new Set(prev.purity?.externalHosts || []);
  const currHosts = curr.purity?.externalHosts || [];
  const newHosts = currHosts.filter((h) => !prevHosts.has(h));
  const wasSpecPure = Boolean(prev.purity?.specPure);
  const nowSpecPure = Boolean(curr.purity?.specPure);
  const purityRegressed = (wasSpecPure && !nowSpecPure) || newHosts.length > 0;

  if (purityRegressed) {
    alerts.push({
      severity: 'HIGH',
      kind: 'PURITY_REGRESSION',
      site: curr.canonicalName,
      chain: curr.network,
      capturedAt: curr.capturedAt,
      message:
        wasSpecPure && !nowSpecPure
          ? `Lost 100% On-Chain purity — new external hosts: ${newHosts.join(', ')}`
          : `New off-chain hosts introduced: ${newHosts.join(', ')}`,
      details: { newHosts, allExternalHosts: currHosts },
    });
  }

  if ((prev.fallbackPath || '') !== (curr.fallbackPath || '')) {
    alerts.push({
      severity: 'MEDIUM',
      kind: 'FALLBACK_CHANGED',
      site: curr.canonicalName,
      chain: curr.network,
      capturedAt: curr.capturedAt,
      message: `Fallback path changed from "${prev.fallbackPath || ''}" to "${curr.fallbackPath || ''}"`,
    });
  }

  return {
    isInitial: false,
    hasChanges: alerts.length > 0,
    ownershipChanged,
    purityRegressed,
    alerts,
    added,
    removed,
    modified,
  };
}
