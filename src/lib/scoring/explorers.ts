import type { ContributionReport } from '../types'
import { computeReport, type ChainData, type OutgoingTx, type TxKind } from './scoring'

/** Runs in both the browser and the server, so nothing here reads process.env. */
export interface ExplorerOptions {
  /** Sent as `apikey` to explorer APIs. */
  apiKey?: string
  /** Per-chain API base override, keyed by chain ID. */
  apiOverrides?: Record<number, string>
  /** Fixed ETH/USD price. When absent the price is fetched. */
  ethPriceUsd?: number
}

export interface ExplorerChain {
  chainId: number
  name: string
  /** Etherscan-compatible API base (Blockscout exposes the same `module=account` API). */
  apiBase: string
  /** True when the native gas token is priced in ETH. */
  usesEth: boolean
}

/** Chains read for scoring. Override any API base through ExplorerOptions.apiOverrides. */
export const SCORING_CHAINS: ExplorerChain[] = [
  { chainId: 1, name: 'Ethereum', apiBase: 'https://eth.blockscout.com/api', usesEth: true },
  { chainId: 8453, name: 'Base', apiBase: 'https://base.blockscout.com/api', usesEth: true },
  { chainId: 42161, name: 'Arbitrum', apiBase: 'https://arbitrum.blockscout.com/api', usesEth: true },
  { chainId: 5042, name: 'Arc', apiBase: 'https://explorer.arc.io/api', usesEth: false },
]

const PAGE_SIZE = 1000
const MAX_PAGES = 5

const SWAP_SELECTORS = new Set([
  '0x38ed1739', '0x8803dbee', '0x7ff36ab5', '0x18cbafe5', '0xfb3bdb41', '0x4a25d94a',
  '0x5c11d795', '0xb6f9de95', '0x791ac947', '0x414bf389', '0xc04b8d59', '0x04e45aaf',
  '0xb858183f', '0x3593564c', '0x12aa3caf', '0x0502b1c5', '0xe449022e', '0x7c025200',
])
const BRIDGE_SELECTORS = new Set(['0x6fd3504e', '0xb1a1a882', '0x9a2ac6d5', '0xe9e05c42'])
const SWAP_NAME = /swap|exactinput|exactoutput|fillorder|multicall/i
const BRIDGE_NAME = /bridge|depositforburn|sendmessage|relay|depositeth|deposittransaction|crosschain/i

interface RawTx {
  timeStamp?: string
  from?: string
  to?: string
  input?: string
  gasUsed?: string
  gasPrice?: string
  functionName?: string
  methodId?: string
}

interface ApiResponse {
  status?: string
  message?: string
  result?: unknown
}

export function classify(tx: RawTx): { kind: TxKind; selector: string } {
  const input = tx.input && tx.input !== '0x' ? tx.input : ''
  const selector = (tx.methodId && tx.methodId.length >= 10 ? tx.methodId : input.slice(0, 10)).toLowerCase()
  if (!input) return { kind: 'transfer', selector: '0x' }
  const name = tx.functionName ?? ''
  if (BRIDGE_SELECTORS.has(selector) || BRIDGE_NAME.test(name)) return { kind: 'bridge', selector }
  if (SWAP_SELECTORS.has(selector) || SWAP_NAME.test(name)) return { kind: 'swap', selector }
  return { kind: 'call', selector: selector || '0x' }
}

async function fetchPage(
  chain: ExplorerChain,
  wallet: string,
  page: number,
  opts: ExplorerOptions,
): Promise<RawTx[]> {
  const base = opts.apiOverrides?.[chain.chainId] ?? chain.apiBase
  const url = new URL(base)
  url.searchParams.set('module', 'account')
  url.searchParams.set('action', 'txlist')
  url.searchParams.set('address', wallet)
  url.searchParams.set('startblock', '0')
  url.searchParams.set('endblock', '99999999')
  url.searchParams.set('page', String(page))
  url.searchParams.set('offset', String(PAGE_SIZE))
  url.searchParams.set('sort', 'asc')
  if (opts.apiKey) url.searchParams.set('apikey', opts.apiKey)
  if (base.includes('etherscan.io')) url.searchParams.set('chainid', String(chain.chainId))

  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('json')) {
    throw new Error(
      `Explorer trả về nội dung không phải JSON (HTTP ${res.status}), có thể bị chặn bởi bot protection. Cần khóa API explorer hoặc URL thay thế.`,
    )
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as ApiResponse
  if (Array.isArray(body.result)) return body.result as RawTx[]
  if (body.status === '0' && /no transactions/i.test(body.message ?? '')) return []
  throw new Error(typeof body.result === 'string' ? body.result : (body.message ?? 'Unexpected response'))
}

export async function loadChain(
  chain: ExplorerChain,
  wallet: string,
  ethUsd: number,
  opts: ExplorerOptions = {},
): Promise<ChainData> {
  const empty: ChainData = {
    chainId: chain.chainId,
    name: chain.name,
    nativeUsd: chain.usesEth ? ethUsd : 1,
    available: true,
    truncated: false,
    outgoing: [],
    incomingCount: 0,
  }
  const me = wallet.toLowerCase()
  try {
    const outgoing: OutgoingTx[] = []
    let incoming = 0
    let truncated = false
    for (let page = 1; page <= MAX_PAGES; page++) {
      const rows = await fetchPage(chain, wallet, page, opts)
      for (const r of rows) {
        if ((r.from ?? '').toLowerCase() === me) {
          const { kind, selector } = classify(r)
          outgoing.push({
            ts: Number(r.timeStamp ?? 0),
            to: (r.to ?? '').toLowerCase(),
            selector,
            feeWei: BigInt(r.gasUsed ?? '0') * BigInt(r.gasPrice ?? '0'),
            kind,
          })
        } else {
          incoming++
        }
      }
      if (rows.length < PAGE_SIZE) break
      if (page === MAX_PAGES) truncated = true
    }
    return { ...empty, outgoing, incomingCount: incoming, truncated }
  } catch (err) {
    return { ...empty, available: false, error: err instanceof Error ? err.message : String(err) }
  }
}

let cachedPrice: { usd: number; at: number } | null = null

/** ETH/USD for fee conversion. Approximation: current price applied to historical fees. */
export async function getEthUsd(opts: ExplorerOptions = {}): Promise<number> {
  const fixed = opts.ethPriceUsd
  if (typeof fixed === 'number' && Number.isFinite(fixed) && fixed > 0) return fixed
  if (cachedPrice && Date.now() - cachedPrice.at < 10 * 60_000) return cachedPrice.usd
  const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd', {
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) throw new Error(`Price source returned HTTP ${res.status}`)
  const body = (await res.json()) as { ethereum?: { usd?: number } }
  const usd = body.ethereum?.usd
  if (typeof usd !== 'number' || !(usd > 0)) throw new Error('Price source returned no ETH price')
  cachedPrice = { usd, at: Date.now() }
  return usd
}

/** Reads every scoring chain for a wallet and computes the contribution report. */
export async function buildReport(wallet: string, opts: ExplorerOptions = {}): Promise<ContributionReport> {
  const ethUsd = await getEthUsd(opts)
  const data = await Promise.all(SCORING_CHAINS.map((c) => loadChain(c, wallet, ethUsd, opts)))
  if (data.every((d) => !d.available)) {
    throw new Error('Không đọc được dữ liệu từ bất kỳ explorer nào. Thử lại sau.')
  }
  return computeReport(wallet, data, Math.floor(Date.now() / 1000))
}
