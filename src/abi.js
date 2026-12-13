// Minimal, bounds-checked EVM ABI encoder/decoder + verified TapeKit selectors & event topics.
// Selectors and topics match TapeOutProtocol/TapeKit kernel/src/selectors.js.

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: false });
const MAX_DYNAMIC = 16 * 1024 * 1024;
const MAX_ARRAY = 50_000;

export const SEL = Object.freeze({
  cpuCount: '0xa94da8a7',
  cpuAt: '0x4bc7cbbd',
  isCPU: '0x5f5a364f',
  accountOf: '0x0c1905e5',
  isOpened: '0x8b508494',
  token: '0xfc0c546a',
  ownerOf: '0x6352211e',
  name: '0x06fdde03',
  fileInfo: '0x6c609107',
  read: '0xccaa7afb',
  readRange: '0x15a4cae2',
  pathCount: '0xb554782b',
  pathsRange: '0xb056072c',
  fallbackPath: '0xa76c7713',
  isContainerLive: '0xdcca979e',
  containerPaidUntil: '0x9ebfd859',
});

export const TOPIC = Object.freeze({
  // SiteRegistry events (TapeKit selectors.js)
  FileSet: '0x13b9b0f05b22c496a9d9a29e7041c56c04670dc98ab327448870f18eb07b6773',
  FileRemoved: '0x8598a19145ba7b62366f9f3e3ceca438df1e575ffa3bef982ed120041131d786',
  FallbackSet: '0x47296cb5a49fb9ae062bb59d2c8932790144b5997d4a4f76f76207bb527f1be0',
  // Standard ERC-721 Transfer(address indexed from, address indexed to, uint256 indexed tokenId)
  Transfer: '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
});

export function hexToBytes(hex) {
  const h = String(hex || '').startsWith('0x') ? String(hex).slice(2) : String(hex || '');
  if (h.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(h)) {
    throw new Error('abi: invalid hex string');
  }
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes) {
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function padTopicAddress(addr) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) throw new Error('abi: bad topic address');
  return '0x' + addr.slice(2).toLowerCase().padStart(64, '0');
}

export function padTopicUint(value) {
  const v = BigInt(value);
  if (v < 0n || v >= 1n << 256n) throw new Error('abi: uint out of range');
  return '0x' + v.toString(16).padStart(64, '0');
}

function encodeWord(n) {
  const v = BigInt(n);
  if (v < 0n || v >= 1n << 256n) throw new Error('abi: uint out of range');
  return v.toString(16).padStart(64, '0');
}

function encodeStatic(type, value) {
  switch (type) {
    case 'address': {
      if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error('abi: bad address');
      return value.slice(2).toLowerCase().padStart(64, '0');
    }
    case 'uint256':
      return encodeWord(value);
    case 'bool':
      return encodeWord(value ? 1 : 0);
    case 'bytes32': {
      const b = hexToBytes(value);
      if (b.length !== 32) throw new Error('abi: bytes32 length');
      return bytesToHex(b).slice(2);
    }
    default:
      throw new Error(`abi: unsupported static type ${type}`);
  }
}

export function encodeCall(selector, types = [], values = []) {
  if (!/^0x[0-9a-fA-F]{8}$/.test(selector)) throw new Error('abi: bad selector');
  if (types.length !== values.length) throw new Error('abi: arity mismatch');
  let head = '';
  let tail = '';
  const headBytes = types.length * 32;
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    if (t === 'string' || t === 'bytes') {
      const b = t === 'string' ? enc.encode(String(values[i])) : hexToBytes(values[i]);
      head += encodeWord(headBytes + tail.length / 2);
      const paddedLen = Math.ceil(b.length / 32) * 64;
      tail += encodeWord(b.length) + bytesToHex(b).slice(2).padEnd(paddedLen, '0');
    } else {
      head += encodeStatic(t, values[i]);
    }
  }
  return selector.toLowerCase() + head + tail;
}

function readU256(b, off) {
  if (!Number.isSafeInteger(off) || off < 0 || off + 32 > b.length) {
    throw new Error('abi: out of bounds');
  }
  let n = 0n;
  for (let i = 0; i < 32; i++) n = (n << 8n) | BigInt(b[off + i]);
  return n;
}

function toSafeOffset(n) {
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('abi: offset too large');
  return Number(n);
}

function readDynamicBytes(b, pos) {
  const len = toSafeOffset(readU256(b, pos));
  if (len > MAX_DYNAMIC || pos + 32 + len > b.length) {
    throw new Error('abi: dynamic length out of bounds');
  }
  return b.slice(pos + 32, pos + 32 + len);
}

function readValue(b, type, off) {
  switch (type) {
    case 'uint':
      return readU256(b, off);
    case 'bool': {
      const n = readU256(b, off);
      if (n > 1n) throw new Error('abi: invalid bool');
      return n === 1n;
    }
    case 'address': {
      const n = readU256(b, off);
      if (n >> 160n) throw new Error('abi: dirty address word');
      return '0x' + n.toString(16).padStart(40, '0');
    }
    case 'bytes32': {
      if (off + 32 > b.length) throw new Error('abi: bytes32 out of bounds');
      return bytesToHex(b.subarray(off, off + 32));
    }
    case 'bytes':
      return readDynamicBytes(b, toSafeOffset(readU256(b, off)));
    case 'string':
      return dec.decode(readDynamicBytes(b, toSafeOffset(readU256(b, off))));
    case 'string[]': {
      const p = toSafeOffset(readU256(b, off));
      const count = toSafeOffset(readU256(b, p));
      if (count > MAX_ARRAY) throw new Error('abi: array too long');
      const base = p + 32;
      const out = [];
      for (let i = 0; i < count; i++) {
        const elemOff = toSafeOffset(readU256(b, base + i * 32));
        out.push(dec.decode(readDynamicBytes(b, base + elemOff)));
      }
      return out;
    }
    default:
      throw new Error(`abi: unsupported decode type ${type}`);
  }
}

export function decodeResult(types, hex) {
  const b = hexToBytes(hex);
  if (b.length < types.length * 32) throw new Error('abi: short return data');
  return types.map((t, i) => readValue(b, t, i * 32));
}

export function extractAddressFromSlot(slotHex) {
  const b = hexToBytes(slotHex);
  if (b.length !== 32) return null;
  const addr = '0x' + bytesToHex(b.subarray(12, 32)).slice(2).toLowerCase();
  return addr === '0x0000000000000000000000000000000000000000' ? null : addr;
}
