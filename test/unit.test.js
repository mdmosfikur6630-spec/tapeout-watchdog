import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSiteInput } from '../src/name.js';
import { encodeCall, decodeResult, SEL } from '../src/abi.js';
import { scanSitePurity } from '../src/purity.js';
import { diffSnapshots, unifiedLineDiff } from '../src/diff.js';

test('parseSiteInput handles BSC, X Layer, Base, gateway URLs, and container addresses', () => {
  const bsc = parseSiteInput('4246.0.tape');
  assert.equal(bsc.network.chainId, 56);
  assert.equal(bsc.tokenId, 4246n);
  assert.equal(bsc.cpu, 0n);
  assert.equal(bsc.canonicalName, '4246.0.tape');

  const xlayer = parseSiteInput('#1@2.344');
  assert.equal(xlayer.network.chainId, 196);
  assert.equal(xlayer.area, 2);
  assert.equal(xlayer.cpu, 344n);
  assert.equal(xlayer.canonicalName, '1.2.344.tape');

  const gw = parseSiteInput('https://1-3-5.tapekit.org/index.html');
  assert.equal(gw.network.chainId, 8453);
  assert.equal(gw.canonicalName, '1.3.5.tape');

  const container = parseSiteInput('0x86DDaEF00401E3F10418398D67D7189fc458eA95', 'bnb');
  assert.equal(container.kind, 'container');
  assert.equal(container.network.chainId, 56);
});

test('ABI encodeCall and decodeResult round-trip basic types', () => {
  const callData = encodeCall(SEL.accountOf, ['address', 'uint256'], [
    '0x68224f668083c29e9800be2a646d42d18cedf7e2',
    4246n,
  ]);
  assert.ok(callData.startsWith(SEL.accountOf));
  assert.equal(callData.length, 10 + 64 * 2);

  const [addr, num] = decodeResult(['address', 'uint'], '0x' + callData.slice(10));
  assert.equal(addr, '0x68224f668083c29e9800be2a646d42d18cedf7e2');
  assert.equal(num, 4246n);
});

test('scanSitePurity distinguishes 100% pure, SPEC-pure with JS URLs, and off-chain HTML/CSS', () => {
  const pure = scanSitePurity([
    { path: 'index.html', contentType: 'text/html', text: '<html><img src="./logo.png"><svg xmlns="http://www.w3.org/2000/svg"></svg></html>' },
  ]);
  assert.equal(pure.specPure, true);
  assert.equal(pure.strictPure, true);
  assert.deepEqual(pure.externalHosts, []);

  const jsOnly = scanSitePurity([
    { path: 'app.js', contentType: 'application/javascript', text: 'fetch("https://api.evil.example/drain")' },
  ]);
  assert.equal(jsOnly.specPure, true);
  assert.equal(jsOnly.strictPure, false);
  assert.deepEqual(jsOnly.externalHosts, ['api.evil.example']);

  const impureHtml = scanSitePurity([
    { path: 'index.html', contentType: 'text/html', text: '<script src="https://cdn.example.com/x.js"></script>' },
  ]);
  assert.equal(impureHtml.specPure, false);
  assert.deepEqual(impureHtml.externalHosts, ['cdn.example.com']);
});

test('diffSnapshots flags ownership transfers, content mutations, and purity regressions', () => {
  const prev = {
    canonicalName: '4246.0.tape',
    network: 'bnb',
    owner: '0x1111111111111111111111111111111111111111',
    proxyCheck: { ok: true },
    fallbackPath: 'index.html',
    purity: { specPure: true, strictPure: true, externalHosts: [] },
    files: [
      { path: 'index.html', size: 20, sha256: '0xaaa', contentType: 'text/html', text: '<h1>Safe</h1>\n<p>v1</p>' },
    ],
    capturedAt: '2026-12-13T00:00:00Z',
  };

  const curr = {
    canonicalName: '4246.0.tape',
    network: 'bnb',
    owner: '0x2222222222222222222222222222222222222222',
    proxyCheck: { ok: true },
    fallbackPath: 'index.html',
    purity: { specPure: false, strictPure: false, externalHosts: ['evil.example'] },
    files: [
      {
        path: 'index.html',
        size: 64,
        sha256: '0xbbb',
        contentType: 'text/html',
        text: '<h1>Safe</h1>\n<script src="https://evil.example/a.js"></script>',
      },
    ],
    capturedAt: '2026-12-13T01:00:00Z',
  };

  const diff = diffSnapshots(prev, curr);
  assert.equal(diff.ownershipChanged, true);
  assert.equal(diff.purityRegressed, true);
  assert.equal(diff.modified.length, 1);
  assert.ok(diff.modified[0].patch.includes('-<p>v1</p>'));
  assert.ok(diff.modified[0].patch.includes('+<script src="https://evil.example/a.js"></script>'));
  const kinds = diff.alerts.map((a) => a.kind);
  assert.ok(kinds.includes('OWNERSHIP_TRANSFER'));
  assert.ok(kinds.includes('SITE_CONTENT_MUTATED'));
  assert.ok(kinds.includes('PURITY_REGRESSION'));
});

test('unifiedLineDiff produces empty string for identical text', () => {
  assert.equal(unifiedLineDiff('a\nb\nc', 'a\nb\nc'), '');
});
