import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data');

function safeSlug(name) {
  return String(name || 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_');
}

export function createStore(dataDir = DEFAULT_DATA_DIR) {
  const snapDir = path.join(dataDir, 'snapshots');
  const alertsPath = path.join(dataDir, 'alerts.json');
  const badgesPath = path.join(dataDir, 'directory-badges.json');

  function ensureDirs() {
    fs.mkdirSync(snapDir, { recursive: true });
  }

  function snapshotFile(canonicalName) {
    return path.join(snapDir, `${safeSlug(canonicalName)}.json`);
  }

  function loadHistory(canonicalName) {
    const fp = snapshotFile(canonicalName);
    if (!fs.existsSync(fp)) return { site: canonicalName, snapshots: [] };
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  }

  function saveSnapshot(snapshot, maxHistory = 20) {
    ensureDirs();
    const history = loadHistory(snapshot.canonicalName);
    const prev = history.snapshots.length
      ? history.snapshots[history.snapshots.length - 1]
      : null;

    history.snapshots.push(snapshot);
    if (history.snapshots.length > maxHistory) {
      history.snapshots = history.snapshots.slice(-maxHistory);
    }

    fs.writeFileSync(snapshotFile(snapshot.canonicalName), JSON.stringify(history, null, 2));
    updateDirectoryBadge(snapshot, history);
    return { prev, history };
  }

  function appendAlerts(newAlerts, maxAlerts = 500) {
    if (!newAlerts || !newAlerts.length) return;
    ensureDirs();
    const current = loadAlerts();
    const merged = [...newAlerts, ...current].slice(0, maxAlerts);
    fs.writeFileSync(alertsPath, JSON.stringify(merged, null, 2));
  }

  function loadAlerts() {
    if (!fs.existsSync(alertsPath)) return [];
    try {
      return JSON.parse(fs.readFileSync(alertsPath, 'utf8'));
    } catch {
      return [];
    }
  }

  function listTrackedSites() {
    if (!fs.existsSync(snapDir)) return [];
    return fs
      .readdirSync(snapDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const data = JSON.parse(fs.readFileSync(path.join(snapDir, f), 'utf8'));
        const latest = data.snapshots[data.snapshots.length - 1];
        return buildBadge(latest, data.snapshots.length);
      });
  }

  function buildBadge(snap, snapshotCount) {
    const latestFileUpdate = (snap.files || []).reduce(
      (max, f) => Math.max(max, Number(f.updatedAt || 0)),
      0
    );
    return {
      site: snap.canonicalName,
      chain: snap.network,
      chainId: snap.chainId,
      container: snap.container,
      owner: snap.owner,
      paidLive: snap.paidLive,
      specPure: snap.purity?.specPure ?? false,
      strictPure: snap.purity?.strictPure ?? false,
      externalHosts: snap.purity?.externalHosts || [],
      fileCount: (snap.files || []).length,
      sha256AllVerified: (snap.files || []).every((f) => f.verified),
      proxyPinnedOk: snap.proxyCheck?.ok ?? false,
      lastFileUpdatedAt: latestFileUpdate ? new Date(latestFileUpdate * 1000).toISOString() : null,
      capturedAt: snap.capturedAt,
      snapshotCount,
    };
  }

  function updateDirectoryBadge(snap, history) {
    ensureDirs();
    let all = {};
    if (fs.existsSync(badgesPath)) {
      try {
        all = JSON.parse(fs.readFileSync(badgesPath, 'utf8'));
      } catch {
        all = {};
      }
    }
    all[snap.canonicalName] = buildBadge(snap, history.snapshots.length);
    fs.writeFileSync(badgesPath, JSON.stringify(all, null, 2));
  }

  return {
    loadHistory,
    saveSnapshot,
    appendAlerts,
    loadAlerts,
    listTrackedSites,
    buildBadge,
  };
}
