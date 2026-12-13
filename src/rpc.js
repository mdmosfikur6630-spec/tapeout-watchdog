import { LIMITS } from './config.js';

/**
 * Lightweight multi-operator JSON-RPC client with timeout, failover,
 * and optional 2-operator quorum verification for critical reads.
 */
export function createRpcClient(network, customUrls = null) {
  const endpoints =
    customUrls && customUrls.length
      ? customUrls.map((url, idx) => ({ url, operator: `custom-${idx}` }))
      : [...network.rpcs];

  let nextId = 1;

  async function postJson(url, payload) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LIMITS.rpcTimeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function callSingle(endpoint, method, params) {
    const data = await postJson(endpoint.url, {
      jsonrpc: '2.0',
      id: nextId++,
      method,
      params,
    });
    if (data.error) {
      const err = new Error(data.error.message || 'RPC error');
      err.code = data.error.code;
      err.isRevert = /revert|execution/i.test(err.message);
      throw err;
    }
    return data.result;
  }

  async function request(method, params = []) {
    let lastErr;
    for (const ep of endpoints) {
      try {
        return await callSingle(ep, method, params);
      } catch (err) {
        if (err.isRevert) throw err;
        lastErr = err;
      }
    }
    throw lastErr || new Error(`All RPC endpoints failed for ${network.name}`);
  }

  async function requestQuorum(method, params = [], minOperators = 2) {
    const uniqueOps = [];
    const seenOps = new Set();
    for (const ep of endpoints) {
      if (!seenOps.has(ep.operator)) {
        seenOps.add(ep.operator);
        uniqueOps.push(ep);
      }
    }

    const settled = await Promise.allSettled(
      uniqueOps.map(async (ep) => ({
        operator: ep.operator,
        value: await callSingle(ep, method, params),
      }))
    );

    const votes = new Map();
    for (const s of settled) {
      if (s.status !== 'fulfilled') continue;
      const key = JSON.stringify(s.value.value);
      if (!votes.has(key)) votes.set(key, { value: s.value.value, operators: [] });
      votes.get(key).operators.push(s.value.operator);
    }

    if (votes.size === 0) {
      const firstErr = settled.find((s) => s.status === 'rejected')?.reason;
      throw firstErr || new Error(`Quorum read failed on ${network.name}`);
    }

    const ranked = [...votes.values()].sort((a, b) => b.operators.length - a.operators.length);
    const winner = ranked[0];
    return {
      value: winner.value,
      agreedOperators: winner.operators,
      quorumMet: winner.operators.length >= Math.min(minOperators, uniqueOps.length),
      divergent: votes.size > 1,
    };
  }

  return { network, endpoints, request, requestQuorum };
}
