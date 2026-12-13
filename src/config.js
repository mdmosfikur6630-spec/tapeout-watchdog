// Mainnet constants verified against TapeOutProtocol/TapeKit kernel/src/config.js
// (BNB Smart Chain, X Layer, Base) — zero invented addresses or RPC endpoints.

export const IMPL_SLOT =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'; // ERC-1967 implementation slot

export const ZERO32 = '0x' + '00'.repeat(32);

export const BSC_MAINNET = Object.freeze({
  chainId: 56,
  key: 'bnb',
  name: 'BNB Smart Chain',
  currency: 'BNB',
  area: null,
  nameSuffix: 'tape',
  factory: '0x68224f668083c29e9800be2a646d42d18cedf7e2',
  opener: '0x021745de2f42a7839d96f2d3634d0294487d81f1',
  registries: Object.freeze(['0xd006ffdd5ae313b17729621a00999cd3c71ce5e6']),
  binding: '0x861ee183de2bbe4a6ecf9d15812c123b566a3db7',
  expectedImpl: Object.freeze({
    '0xd006ffdd5ae313b17729621a00999cd3c71ce5e6': Object.freeze([
      '0x1d279d138a4d803378a7d4557c056f1bed53c261',
    ]),
    '0x861ee183de2bbe4a6ecf9d15812c123b566a3db7': Object.freeze([
      '0xaa226181a6588d3f9ac0035e5f3dbaf311039bce',
      '0x4e8684eaea48b524245b2191dee451eaa1c1ca94',
    ]),
  }),
  rpcs: Object.freeze([
    { url: 'https://bsc-dataseed.bnbchain.org', operator: 'nodereal' },
    { url: 'https://bsc-rpc.publicnode.com', operator: 'allnodes' },
    { url: 'https://bsc-mainnet.public.blastapi.io', operator: 'alchemy' },
    { url: 'https://bsc.drpc.org', operator: 'drpc' },
  ]),
});

const L2_SHARED = Object.freeze({
  factory: '0x1f09daefa827f02cbb40967cc91b259763760761',
  opener: '0x536add8f30f03b69f6fbf29d425a816a0dc50106',
  registries: Object.freeze(['0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6']),
  binding: '0x68809fd2fb343aa57d0aeb7f33defe477c9666f9',
  expectedImpl: Object.freeze({
    '0xd6efb7adcc9c83dc4924ad56f6a8e4e969b9adb6': Object.freeze([
      '0xa85c4143d1d4a77f54b8e4ecc9e6d1418afea45f',
    ]),
    '0x68809fd2fb343aa57d0aeb7f33defe477c9666f9': Object.freeze([
      '0x5ebf29b80789e548907c707530c3c7607c4347df',
    ]),
  }),
  nameSuffix: 'tape',
});

export const XLAYER_MAINNET = Object.freeze({
  chainId: 196,
  key: 'xlayer',
  name: 'X Layer',
  currency: 'OKB',
  area: 2,
  ...L2_SHARED,
  rpcs: Object.freeze([
    { url: 'https://rpc.xlayer.tech', operator: 'okx' },
    { url: 'https://xlayerrpc.okx.com', operator: 'okx' },
    { url: 'https://xlayer.drpc.org', operator: 'drpc' },
  ]),
});

export const BASE_MAINNET = Object.freeze({
  chainId: 8453,
  key: 'base',
  name: 'Base',
  currency: 'ETH',
  area: 3,
  ...L2_SHARED,
  rpcs: Object.freeze([
    { url: 'https://mainnet.base.org', operator: 'coinbase' },
    { url: 'https://base-rpc.publicnode.com', operator: 'publicnode' },
    { url: 'https://base.drpc.org', operator: 'drpc' },
  ]),
});

export const NETWORKS = Object.freeze([BSC_MAINNET, XLAYER_MAINNET, BASE_MAINNET]);

export function networkByArea(area) {
  if (area === null || area === undefined) return BSC_MAINNET;
  return NETWORKS.find((n) => n.area !== null && n.area === Number(area)) || null;
}

export function networkByKey(key) {
  const k = String(key || '').toLowerCase();
  return NETWORKS.find((n) => n.key === k || String(n.chainId) === k) || null;
}

export const LIMITS = Object.freeze({
  rangeBytes: 96 * 1024,
  maxFileBytes: 4 * 1024 * 1024,
  maxManifestPaths: 2_000,
  maxTextDiffBytes: 256 * 1024,
  rpcTimeoutMs: 12_000,
});
