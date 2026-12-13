import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectSite } from './inspector.js';
import { diffSnapshots } from './diff.js';
import { createStore } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_HTML = path.resolve(__dirname, '../public/index.html');

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
  });
  res.end(body);
}

export function startServer({ host = '127.0.0.1', port = 3000, dataDir } = {}) {
  const store = createStore(dataDir);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${host}:${port}`);

      if (url.pathname === '/' || url.pathname === '/index.html') {
        const html = fs.readFileSync(PUBLIC_HTML, 'utf8');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (url.pathname === '/src/shader-bg.js') {
        const js = fs.readFileSync(path.resolve(__dirname, './shader-bg.js'), 'utf8');
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
        res.end(js);
        return;
      }

      if (url.pathname === '/api/sites') {
        sendJson(res, 200, { sites: store.listTrackedSites() });
        return;
      }

      if (url.pathname === '/api/alerts') {
        sendJson(res, 200, { alerts: store.loadAlerts() });
        return;
      }

      if (url.pathname === '/api/inspect') {
        const site = url.searchParams.get('site');
        const chain = url.searchParams.get('chain') || null;
        if (!site) {
          sendJson(res, 400, { error: 'Missing ?site= parameter (e.g. 4246.0.tape)' });
          return;
        }
        const snap = await inspectSite(site, { chain });
        const { prev, history } = store.saveSnapshot(snap);
        const diff = diffSnapshots(prev, snap);
        store.appendAlerts(diff.alerts);
        sendJson(res, 200, {
          badge: store.buildBadge(snap, history.snapshots.length),
          snapshot: snap,
          diff,
        });
        return;
      }

      if (url.pathname === '/api/diff') {
        const site = url.searchParams.get('site');
        if (!site) {
          sendJson(res, 400, { error: 'Missing ?site= parameter' });
          return;
        }
        const history = store.loadHistory(site);
        if (history.snapshots.length < 2) {
          sendJson(res, 200, {
            site,
            snapshotCount: history.snapshots.length,
            diff: null,
            message: 'Need at least 2 snapshots to compute a diff.',
          });
          return;
        }
        const prev = history.snapshots[history.snapshots.length - 2];
        const curr = history.snapshots[history.snapshots.length - 1];
        sendJson(res, 200, {
          site,
          fromCapturedAt: prev.capturedAt,
          toCapturedAt: curr.capturedAt,
          diff: diffSnapshots(prev, curr),
        });
        return;
      }

      if (url.pathname === '/api/badge') {
        const site = url.searchParams.get('site');
        if (!site) {
          sendJson(res, 400, { error: 'Missing ?site= parameter' });
          return;
        }
        const history = store.loadHistory(site);
        if (!history.snapshots.length) {
          sendJson(res, 404, { error: `No snapshot recorded for ${site}` });
          return;
        }
        const latest = history.snapshots[history.snapshots.length - 1];
        sendJson(res, 200, store.buildBadge(latest, history.snapshots.length));
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err.message || String(err) });
    }
  });

  server.listen(port, host, () => {
    console.log(`[tapeout-watchdog] listening on http://${host}:${port}`);
  });
  return server;
}
