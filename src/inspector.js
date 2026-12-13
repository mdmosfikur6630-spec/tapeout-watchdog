import { IMPL_SLOT, LIMITS, ZERO32 } from './config.js';
import {
  SEL,
  TOPIC,
  bytesToHex,
  decodeResult,
  encodeCall,
  extractAddressFromSlot,
  padTopicAddress,
  padTopicUint,
} from './abi.js';
import { parseSiteInput } from './name.js';
import { createRpcClient } from './rpc.js';
import { scanSitePurity } from './purity.js';

async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return bytesToHex(new Uint8Array(digest));
}

function isTextContent(path, contentType) {
  return (
    /^(text\/|application\/(javascript|json|xml|svg\+xml))/i.test(contentType || '') ||
    /\.(html?|css|m?js|cjs|json|svg|txt|md|xml)$/i.test(path || '')
  );
}

async function ethCall(rpc, to, selector, types, values, outTypes, blockTag) {
  const data = encodeCall(selector, types, values);
  const raw = await rpc.request('eth_call', [{ to, data }, blockTag]);
  return decodeResult(outTypes, raw);
}

export async function inspectSite(input, options = {}) {
  const parsed = parseSiteInput(input, options.chain || null);
  const net = parsed.network;
  const rpc = createRpcClient(net, options.rpcs || null);

  const blockQuorum = await rpc.requestQuorum('eth_blockNumber', [], 2);
  const latestBlockNum = Number(BigInt(blockQuorum.value));
  const pinnedBlockNum = Math.max(0, latestBlockNum - 2);
  const blockTag = '0x' + pinnedBlockNum.toString(16);

  const storeAddrs = [...net.registries, net.binding];
  const storeChecks = await Promise.all(
    storeAddrs.map(async (address) => {
      const slotHex = await rpc.request('eth_getStorageAt', [address, IMPL_SLOT, blockTag]);
      const impl = extractAddressFromSlot(slotHex);
      const expected = net.expectedImpl[address] || [];
      return { address, impl, expected, ok: Boolean(impl && expected.includes(impl)) };
    })
  );
  const proxyCheck = { ok: storeChecks.every((s) => s.ok), stores: storeChecks };

  let container = parsed.container || null;
  let processor = null;
  let cpuName = null;
  let tokenId = parsed.tokenId !== undefined ? parsed.tokenId.toString() : null;
  let opened = null;
  let owner = null;

  if (parsed.kind === 'name') {
    const [cpuAddr] = await ethCall(
      rpc,
      net.factory,
      SEL.cpuAt,
      ['uint256'],
      [parsed.cpu],
      ['address'],
      blockTag
    );
    processor = cpuAddr;

    const [[acct], [isOpen], ownerRes, nameRes] = await Promise.all([
      ethCall(rpc, net.opener, SEL.accountOf, ['address', 'uint256'], [processor, parsed.tokenId], ['address'], blockTag),
      ethCall(rpc, net.opener, SEL.isOpened, ['address', 'uint256'], [processor, parsed.tokenId], ['bool'], blockTag),
      ethCall(rpc, processor, SEL.ownerOf, ['uint256'], [parsed.tokenId], ['address'], blockTag).catch(() => [null]),
      ethCall(rpc, processor, SEL.name, [], [], ['string'], blockTag).catch(() => [null]),
    ]);
    container = acct;
    opened = isOpen;
    owner = ownerRes[0];
    cpuName = nameRes[0];
  } else {
    try {
      const [cId, proc, tid] = await ethCall(
        rpc,
        container,
        SEL.token,
        [],
        [],
        ['uint', 'address', 'uint'],
        blockTag
      );
      if (Number(cId) === net.chainId) {
        processor = proc;
        tokenId = tid.toString();
        const [ownerAddr] = await ethCall(rpc, processor, SEL.ownerOf, ['uint256'], [tid], ['address'], blockTag);
        owner = ownerAddr;
        opened = true;
      }
    } catch {
      // Non-ERC6551 or unopened container
    }
  }

  let paidLive = false;
  let paidUntil = 0;
  try {
    const [live] = await ethCall(rpc, net.binding, SEL.isContainerLive, ['address'], [container], ['bool'], blockTag);
    const [until] = await ethCall(rpc, net.binding, SEL.containerPaidUntil, ['address'], [container], ['uint'], blockTag);
    paidLive = live;
    paidUntil = Number(until);
  } catch {
    // Legacy binding or unpaid
  }

  const registry = net.registries[0];
  const [pathCountBig] = await ethCall(rpc, registry, SEL.pathCount, ['address'], [container], ['uint'], blockTag);
  const totalPaths = Math.min(Number(pathCountBig), LIMITS.maxManifestPaths);

  let fallbackPath = '';
  try {
    [fallbackPath] = await ethCall(rpc, registry, SEL.fallbackPath, ['address'], [container], ['string'], blockTag);
  } catch {
    fallbackPath = '';
  }

  const paths = [];
  const PAGE = 100;
  for (let offset = 0; offset < totalPaths; offset += PAGE) {
    const [page] = await ethCall(
      rpc,
      registry,
      SEL.pathsRange,
      ['address', 'uint256', 'uint256'],
      [container, offset, Math.min(PAGE, totalPaths - offset)],
      ['string[]'],
      blockTag
    );
    paths.push(...page);
  }

  const files = [];
  const td = new TextDecoder('utf-8', { fatal: false });
  for (const filePath of paths) {
    const [sizeBig, contentType, declaredSha, updatedAtBig, chunkCountBig] = await ethCall(
      rpc,
      registry,
      SEL.fileInfo,
      ['address', 'string'],
      [container, filePath],
      ['uint', 'string', 'bytes32', 'uint', 'uint'],
      blockTag
    );
    const size = Number(sizeBig);
    const declared = declaredSha.toLowerCase();
    const updatedAt = Number(updatedAtBig);
    const chunkCount = Number(chunkCountBig);

    let bytes = null;
    let actualSha = null;
    let verified = false;
    let text = undefined;
    let skippedReason = null;

    if (size > LIMITS.maxFileBytes) {
      skippedReason = `exceeds watchdog cap (${LIMITS.maxFileBytes} bytes)`;
    } else if (size === 0) {
      bytes = new Uint8Array(0);
      actualSha = await sha256Hex(bytes);
      verified = declared === ZERO32 || declared === actualSha;
    } else {
      bytes = await readFileBytes(rpc, registry, container, filePath, size, blockTag);
      actualSha = await sha256Hex(bytes);
      verified = bytes.length === size && (declared === ZERO32 || actualSha === declared);
      if (isTextContent(filePath, contentType) && size <= LIMITS.maxTextDiffBytes) {
        text = td.decode(bytes);
      }
    }

    files.push({
      path: filePath,
      size,
      contentType,
      declaredSha: declared,
      sha256: actualSha || declared,
      updatedAt,
      chunkCount,
      verified,
      skippedReason,
      ...(text !== undefined ? { text } : {}),
    });
  }

  const purity = scanSitePurity(files);

  const logLookback = Number(options.logLookbackBlocks || 2000);
  const recentEvents = await fetchRecentEvents(
    rpc,
    registry,
    container,
    processor,
    tokenId,
    Math.max(0, pinnedBlockNum - logLookback),
    pinnedBlockNum
  );

  return {
    canonicalName: parsed.canonicalName,
    network: net.key,
    networkName: net.name,
    chainId: net.chainId,
    blockNumber: pinnedBlockNum,
    quorum: {
      agreedOperators: blockQuorum.agreedOperators,
      quorumMet: blockQuorum.quorumMet,
    },
    proxyCheck,
    processor,
    cpuName,
    tokenId,
    container,
    opened,
    owner,
    paidLive,
    paidUntil,
    registry,
    fallbackPath,
    files,
    purity,
    recentEvents,
    capturedAt: new Date().toISOString(),
  };
}

async function readFileBytes(rpc, registry, container, filePath, size, blockTag) {
  if (size <= LIMITS.rangeBytes) {
    const [chunk] = await ethCall(
      rpc,
      registry,
      SEL.read,
      ['address', 'string'],
      [container, filePath],
      ['bytes'],
      blockTag
    );
    return chunk;
  }

  const out = new Uint8Array(size);
  let offset = 0;
  while (offset < size) {
    const len = Math.min(LIMITS.rangeBytes, size - offset);
    const [chunk] = await ethCall(
      rpc,
      registry,
      SEL.readRange,
      ['address', 'string', 'uint256', 'uint256'],
      [container, filePath, offset, len],
      ['bytes'],
      blockTag
    );
    out.set(chunk, offset);
    offset += chunk.length;
    if (chunk.length === 0) break;
  }
  return out;
}

async function fetchRecentEvents(rpc, registry, container, processor, tokenId, fromBlock, toBlock) {
  const events = [];
  const fromHex = '0x' + fromBlock.toString(16);
  const toHex = '0x' + toBlock.toString(16);

  try {
    const siteLogs = await rpc.request('eth_getLogs', [
      {
        address: registry,
        fromBlock: fromHex,
        toBlock: toHex,
        topics: [[TOPIC.FileSet, TOPIC.FileRemoved, TOPIC.FallbackSet], padTopicAddress(container)],
      },
    ]);
    for (const log of siteLogs || []) {
      const kind =
        log.topics[0] === TOPIC.FileSet
          ? 'FileSet'
          : log.topics[0] === TOPIC.FileRemoved
            ? 'FileRemoved'
            : 'FallbackSet';
      events.push({
        kind,
        blockNumber: Number(BigInt(log.blockNumber)),
        txHash: log.transactionHash,
      });
    }
  } catch {
    // Public RPC log range limits are non-fatal
  }

  if (processor && tokenId !== null) {
    try {
      const transferLogs = await rpc.request('eth_getLogs', [
        {
          address: processor,
          fromBlock: fromHex,
          toBlock: toHex,
          topics: [TOPIC.Transfer, null, null, padTopicUint(BigInt(tokenId))],
        },
      ]);
      for (const log of transferLogs || []) {
        events.push({
          kind: 'OwnershipTransfer',
          from: '0x' + log.topics[1].slice(26),
          to: '0x' + log.topics[2].slice(26),
          blockNumber: Number(BigInt(log.blockNumber)),
          txHash: log.transactionHash,
        });
      }
    } catch {
      // Non-fatal on rate-limited public RPCs
    }
  }

  return events.sort((a, b) => b.blockNumber - a.blockNumber);
}
