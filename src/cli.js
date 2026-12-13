#!/usr/bin/env node
import fs from 'node:fs';
import { inspectSite } from './inspector.js';
import { diffSnapshots } from './diff.js';
import { createStore } from './store.js';
import { startServer } from './server.js';

function usage() {
  console.log(`tapeout-watchdog — Live DeWEB Site Diff, Container Ownership & Purity Watchdog

Usage:
  node src/cli.js inspect <site> [--chain bnb|xlayer|base] [--json]
  node src/cli.js watch <watchlist.json>
  node src/cli.js diff <site>
  node src/cli.js serve [--port 3000] [--host 127.0.0.1]

Examples:
  node src/cli.js inspect 4246.0.tape
  node src/cli.js inspect 1.2.344.tape
  node src/cli.js watch watchlist.example.json
  node src/cli.js serve --port 3000`);
}

function getFlag(args, name, fallback = null) {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
}

function printSummary(snap, diff) {
  const badge = snap.purity.strictPure
    ? '100% ON-CHAIN (STRICT)'
    : snap.purity.specPure
      ? 'SPEC-PURE (JS LITERAL URLS FOUND)'
      : 'OFF-CHAIN REFS DETECTED';

  console.log(`\n=== ${snap.canonicalName} (${snap.networkName}, chainId ${snap.chainId}) ===`);
  console.log(`Block:      #${snap.blockNumber} (quorum: ${snap.quorum.agreedOperators.join(', ') || 'single'})`);
  console.log(`Container:  ${snap.container} (opened=${snap.opened}, paidLive=${snap.paidLive})`);
  console.log(`Owner NFT:  ${snap.owner || 'unknown'}`);
  console.log(`Proxy Pin:  ${snap.proxyCheck.ok ? 'OK (pinned)' : 'MISMATCH!'}`);
  console.log(`Purity:     ${badge}`);
  if (snap.purity.externalHosts.length) {
    console.log(`Ext Hosts:  ${snap.purity.externalHosts.join(', ')}`);
  }
  const verifiedCount = snap.files.filter((f) => f.verified).length;
  console.log(`Files:      ${snap.files.length} total (${verifiedCount}/${snap.files.length} SHA-256 verified)`);
  for (const f of snap.files.slice(0, 15)) {
    const dt = f.updatedAt ? new Date(f.updatedAt * 1000).toISOString().slice(0, 19) + 'Z' : 'n/a';
    console.log(`  - ${f.path} (${f.size} B, updated ${dt}, sha256 ${f.verified ? 'OK' : 'FAIL'})`);
  }
  if (snap.files.length > 15) console.log(`  ... +${snap.files.length - 15} more files`);

  if (diff && !diff.isInitial) {
    console.log(`Diff:       ${diff.hasChanges ? `${diff.alerts.length} alert(s)` : 'no changes since last snapshot'}`);
    for (const a of diff.alerts) {
      console.log(`  [${a.severity}] ${a.kind}: ${a.message}`);
    }
  } else {
    console.log(`Diff:       initial baseline snapshot saved`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '-h' || cmd === '--help') {
    usage();
    process.exit(0);
  }

  const store = createStore();

  if (cmd === 'inspect') {
    const target = args[1];
    if (!target) {
      console.error('Error: missing <site>');
      process.exit(1);
    }
    const chain = getFlag(args, '--chain', null);
    const asJson = args.includes('--json');
    const snap = await inspectSite(target, { chain });
    const { prev } = store.saveSnapshot(snap);
    const diff = diffSnapshots(prev, snap);
    store.appendAlerts(diff.alerts);
    if (asJson) {
      console.log(JSON.stringify({ snapshot: snap, diff }, null, 2));
    } else {
      printSummary(snap, diff);
    }
    return;
  }

  if (cmd === 'watch') {
    const listPath = args[1] || 'watchlist.example.json';
    const config = JSON.parse(fs.readFileSync(listPath, 'utf8'));
    const sites = config.sites || [];
    let alertCount = 0;
    for (const entry of sites) {
      const name = typeof entry === 'string' ? entry : entry.name;
      try {
        const snap = await inspectSite(name, { chain: entry.chain || null });
        const { prev } = store.saveSnapshot(snap);
        const diff = diffSnapshots(prev, snap);
        store.appendAlerts(diff.alerts);
        alertCount += diff.alerts.length;
        printSummary(snap, diff);
      } catch (err) {
        console.error(`[ERROR] ${name}: ${err.message}`);
      }
    }
    console.log(`\nWatch run complete: ${sites.length} site(s) checked, ${alertCount} new alert(s).`);
    return;
  }

  if (cmd === 'diff') {
    const target = args[1];
    if (!target) {
      console.error('Error: missing <site>');
      process.exit(1);
    }
    const history = store.loadHistory(target);
    if (history.snapshots.length < 2) {
      console.log(`Not enough snapshots for ${target} (found ${history.snapshots.length}, need >= 2).`);
      return;
    }
    const prev = history.snapshots[history.snapshots.length - 2];
    const curr = history.snapshots[history.snapshots.length - 1];
    const d = diffSnapshots(prev, curr);
    console.log(JSON.stringify(d, null, 2));
    return;
  }

  if (cmd === 'serve') {
    const port = Number(getFlag(args, '--port', 3000));
    const host = getFlag(args, '--host', '127.0.0.1');
    startServer({ host, port });
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
