import {
  SCORING_VERSION,
  type ChainActivity,
  type ContributionReport,
  type TierId,
} from '../types'

export type TxKind = 'swap' | 'bridge' | 'call' | 'transfer'

/** One transaction sent BY the wallet. */
export interface OutgoingTx {
  ts: number
  to: string
  selector: string
  feeWei: bigint
  kind: TxKind
}

export interface ChainData {
  chainId: number
  name: string
  /** USD value of one whole native unit (1 on Arc, where gas is USDC). */
  nativeUsd: number
  available: boolean
  error?: string
  truncated: boolean
  outgoing: OutgoingTx[]
  incomingCount: number
}

const DAY = 86_400
const WEEK = 7 * DAY

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round2 = (v: number) => Math.round(v * 100) / 100

export class NoActivityError extends Error {
  constructor() {
    super('Không tìm thấy giao dịch gửi đi nào của ví này trên các chain được hỗ trợ.')
    this.name = 'NoActivityError'
  }
}

function feeUsd(tx: OutgoingTx, nativeUsd: number): number {
  // Split the wei value so a large fee never loses precision before the float conversion.
  const whole = Number(tx.feeWei / 10n ** 12n) / 1e6
  return whole * nativeUsd
}

function maxWindowCount(sortedTs: number[], windowSeconds: number): number {
  let best = 0
  let left = 0
  for (let right = 0; right < sortedTs.length; right++) {
    while (sortedTs[right] - sortedTs[left] > windowSeconds) left++
    best = Math.max(best, right - left + 1)
  }
  return best
}

/**
 * Scoring model v1. Contribution is judged on time, consistency, breadth and
 * real usage. Money spent is capped and weighted low on purpose: spending more
 * does not make a wallet a better contributor.
 */
export function computeReport(wallet: string, data: ChainData[], now: number): ContributionReport {
  const all: OutgoingTx[] = data.flatMap((c) => c.outgoing)
  if (all.length === 0) throw new NoActivityError()

  const flags: string[] = []
  const chains: ChainActivity[] = data.map((c) => {
    const contracts = new Set(c.outgoing.filter((t) => t.kind !== 'transfer').map((t) => t.to))
    const ts = c.outgoing.map((t) => t.ts)
    const gas = c.outgoing.reduce((sum, t) => sum + feeUsd(t, c.nativeUsd), 0)
    if (!c.available) flags.push(`chain_unavailable:${c.name}`)
    if (c.truncated) flags.push(`truncated:${c.name}`)
    return {
      chainId: c.chainId,
      name: c.name,
      available: c.available,
      error: c.error,
      truncated: c.truncated,
      outgoingTxCount: c.outgoing.length,
      incomingTxCount: c.incomingCount,
      gasSpentUsd: round2(gas),
      swapCount: c.outgoing.filter((t) => t.kind === 'swap').length,
      bridgeCount: c.outgoing.filter((t) => t.kind === 'bridge').length,
      contractCalls: c.outgoing.filter((t) => t.kind !== 'transfer').length,
      uniqueContracts: contracts.size,
      firstTxAt: ts.length ? Math.min(...ts) : null,
      lastTxAt: ts.length ? Math.max(...ts) : null,
    }
  })

  const n = all.length
  const sortedTs = all.map((t) => t.ts).sort((a, b) => a - b)
  const spanDays = (sortedTs[n - 1] - sortedTs[0]) / DAY
  const activeWeeks = new Set(sortedTs.map((t) => Math.floor(t / WEEK))).size
  const contractSet = new Set(
    data.flatMap((c) => c.outgoing.filter((t) => t.kind !== 'transfer').map((t) => `${c.chainId}:${t.to}`)),
  )
  const swapCount = all.filter((t) => t.kind === 'swap').length
  const bridgeCount = all.filter((t) => t.kind === 'bridge').length
  const callCount = all.filter((t) => t.kind !== 'transfer').length
  const chainsUsed = data.filter((c) => c.outgoing.length > 0).length
  const gasUsd = data.reduce(
    (sum, c) => sum + c.outgoing.reduce((s, t) => s + feeUsd(t, c.nativeUsd), 0),
    0,
  )

  // Repetition: one (contract, method) pair dominating the history.
  const patternCounts = new Map<string, number>()
  for (const c of data) {
    for (const t of c.outgoing) {
      const key = `${c.chainId}:${t.to}:${t.selector}`
      patternCounts.set(key, (patternCounts.get(key) ?? 0) + 1)
    }
  }
  const topPatternShare = Math.max(...patternCounts.values()) / n
  const burstShare = maxWindowCount(sortedTs, 3 * DAY) / n

  const longevity = 250 * clamp(spanDays / 180, 0, 1)
  const consistency = 200 * clamp(activeWeeks / 16, 0, 1)
  const diversity = 150 * clamp(contractSet.size / 12, 0, 1)
  const usage =
    100 * (callCount / n) +
    // Money is capped and low-weight: past about $100 of fees it adds nothing.
    50 * clamp(Math.log10(1 + gasUsd) / Math.log10(101), 0, 1) +
    100 * clamp((swapCount + bridgeCount) / 10, 0, 1)
  const chainScore = 50 * Math.min(3, chainsUsed)

  let penalties = 0
  if (n >= 20 && topPatternShare > 0.7) {
    penalties += 250 * clamp((topPatternShare - 0.7) / 0.3, 0, 1)
    flags.push('repetitive_pattern')
  }
  if (n >= 15 && burstShare > 0.6) {
    penalties += 200 * clamp((burstShare - 0.6) / 0.4, 0, 1)
    flags.push('activity_burst')
  }
  const youngHighVolume = spanDays < 7 && n >= 10
  if (youngHighVolume) flags.push('young_wallet_high_volume')

  const raw = longevity + consistency + diversity + usage + chainScore - penalties
  const score = Math.round(clamp(raw, 0, 1000))

  let tier: TierId
  if (penalties >= 150 || (youngHighVolume && penalties > 0)) tier = 3
  else if (score >= 550 && spanDays >= 30) tier = 1
  else tier = 2

  return {
    scoringVersion: SCORING_VERSION,
    wallet: wallet.toLowerCase(),
    generatedAt: now,
    chains,
    totals: {
      outgoingTxCount: n,
      activeWeeks,
      spanDays: round2(spanDays),
      uniqueContracts: contractSet.size,
      swapCount,
      bridgeCount,
      gasSpentUsd: round2(gasUsd),
      chainsUsed,
      topPatternShare: round2(topPatternShare),
      burstShare: round2(burstShare),
    },
    breakdown: {
      longevity: Math.round(longevity),
      consistency: Math.round(consistency),
      diversity: Math.round(diversity),
      usage: Math.round(usage),
      chains: Math.round(chainScore),
      penalties: Math.round(penalties),
    },
    flags,
    score,
    tier,
    gasSpentUsd6: BigInt(Math.round(gasUsd * 1e6)).toString(),
  }
}
