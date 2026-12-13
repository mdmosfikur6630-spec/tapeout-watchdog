# TapeOut Watchdog

**Live Website:** https://mdmosfikur6630-spec.github.io/tapeout-watchdog/

**Live DeWEB Site Diff, Container NFT Ownership-Transfer & 100%-On-Chain Purity Monitor** for the [TapeOut](https://tapeout.link/) ecosystem across **BNB Smart Chain**, **X Layer**, and **Base**.

Zero runtime dependencies (Node.js ≥ 18 ESM). Reads directly from on-chain `SiteRegistry`, `DomainBinding`, `ProcessorFactory`, and `ContainerOpener` contracts using verified constants from [`TapeOutProtocol/TapeKit`](https://github.com/TapeOutProtocol/TapeKit).

## Why this exists

TapeKit verifies that the bytes you load *today* match the SHA-256 hash on-chain *today*. It does **not** tell you:
- That a DeWEB site's **ERC-6551 circuit container NFT changed owner** yesterday (new operator, new trust boundary).
- That the owner silently mutated `index.html` or JavaScript inside `SiteRegistry` — and **exact line-by-line diffs** of what changed.
- That a previously **"100% On-Chain"** (`SPEC.md §8`) site started loading external scripts, CDNs, or off-chain API/WebSocket endpoints.
- That a `SiteRegistry` or `DomainBinding` ERC-1967 proxy implementation drifted from the pinned audited implementation.

`tapeout-watchdog` fills that gap for [`tapeout.link`](https://tapeout.link/) directory cards, security reviewers, and DeWEB users.

## Features

- **Multi-Chain Resolution**: Supports BNB Smart Chain (`4246.0.tape`), X Layer (`1.2.344.tape`), Base (`1.3.5.tape`), `#id@cpu`, `tape://`, gateway URLs (`https://4246-0.tapekit.org/`), and raw container addresses.
- **Byte-for-Byte SHA-256 Verification**: Downloads every file from `SiteRegistry` (`read` / `readRange`) and verifies size + SHA-256 locally.
- **ERC-1967 Proxy Pinning & Multi-Operator Quorum**: Checks `SiteRegistry` and `DomainBinding` implementation slots against pinned audited implementations and checks block-height quorum across independent RPC operators.
- **SPEC.md §8 + JS Purity Scanner**: Audits HTML/CSS attributes (`src`, `href`, `srcset`, `url()`, `@import`, `meta refresh`) plus JavaScript string literals (`http(s)://`, `wss://`) to flag off-chain dependencies and purity regressions.
- **Snapshot Diff & Alert Engine**: Stores per-site history in `data/snapshots/`, generates unified line-by-line text diffs, and emits `CRITICAL` / `HIGH` / `MEDIUM` alerts for `OWNERSHIP_TRANSFER`, `PROXY_IMPL_MISMATCH`, `SITE_CONTENT_MUTATED`, `PURITY_REGRESSION`, and `FALLBACK_CHANGED`.
- **Directory Badge API + Web UI**: Serves a dark-mode dashboard and `/api/badge?site=...` JSON endpoint ready for direct integration into `tapeout.link` cards.

## Quick Start

```bash
git clone https://github.com/mdmosfikur6630-spec/tapeout-watchdog.git
cd tapeout-watchdog

# Run unit tests (offline)
npm test

# Inspect a live DeWEB site on BNB Smart Chain (read-only, no wallet needed)
node src/cli.js inspect 4246.0.tape

# Batch-watch a list of DeWEB sites and record diffs/alerts
node src/cli.js watch watchlist.example.json

# Start the local Watchdog Web UI & JSON API on http://127.0.0.1:3000
node src/cli.js serve --port 3000
```

## HTTP API (for `tapeout.link` Integration)

| Endpoint | Description |
|---|---|
| `GET /` | Interactive Watchdog Web UI |
| `GET /api/inspect?site=4246.0.tape` | Live on-chain inspect + snapshot save + diff |
| `GET /api/badge?site=4246.0.tape` | Compact trust badge JSON (`specPure`, `strictPure`, `owner`, `proxyPinnedOk`, `lastFileUpdatedAt`) |
| `GET /api/diff?site=4246.0.tape` | Diff & unified text patches between the latest two snapshots |
| `GET /api/sites` | All tracked sites and their latest trust badges |
| `GET /api/alerts` | Chronological feed of ownership, mutation, and purity alerts |

## Contract Provenance

All mainnet contract addresses, ERC-1967 pinned implementations, selectors, and `SiteRegistry` event topics in `src/config.js` and `src/abi.js` are sourced directly from `TapeOutProtocol/TapeKit` (`kernel/src/config.js` and `kernel/src/selectors.js`).

## License

MIT
