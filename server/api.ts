import {
  createPublicClient,
  defineChain,
  getAddress,
  http,
  isAddress,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { requireChain } from '../src/onchain-facts'
import { DOMAIN_NAME, DOMAIN_VERSION, passportAbi, scoreTypes } from '../src/lib/passport'
import type { AppConfig, AttestResponse, ContributionReport } from '../src/lib/types'
import { SCORING_CHAINS, buildReport, type ExplorerOptions } from '../src/lib/scoring/explorers'
import { NoActivityError } from '../src/lib/scoring/scoring'

const SIGNATURE_TTL_SECONDS = 15 * 60

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
}

function fail(status: number, message: string): Response {
  return json({ error: message }, status)
}

function targetChainId(): number {
  const raw = Number(process.env.CHAIN_ID ?? 5042)
  return Number.isInteger(raw) ? raw : 5042
}

function passportAddress(): Address | null {
  const a = process.env.PASSPORT_ADDRESS
  return a && isAddress(a) ? getAddress(a) : null
}

function scorerAccount() {
  const key = process.env.SCORER_PRIVATE_KEY
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return null
  return privateKeyToAccount(key as Hex)
}

function publicClient() {
  const info = requireChain(targetChainId())
  const chain = defineChain({
    id: info.chainId,
    name: info.name,
    nativeCurrency: { name: info.nativeCurrency.symbol, symbol: info.nativeCurrency.symbol, decimals: info.nativeCurrency.decimals },
    rpcUrls: { default: { http: [...info.rpcUrls] } },
  })
  return createPublicClient({ chain, transport: http() })
}

// Simple in-memory rate limit: 12 requests per minute per client.
const hits = new Map<string, number[]>()
function rateLimited(ip: string): boolean {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  hits.set(ip, recent)
  return recent.length > 12
}

/** Canonical JSON: sorted keys, so the evidence hash is reproducible. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function explorerOptions(): ExplorerOptions {
  const apiOverrides: Record<number, string> = {}
  for (const c of SCORING_CHAINS) {
    const v = process.env[`EXPLORER_API_${c.chainId}`]
    if (v) apiOverrides[c.chainId] = v
  }
  const price = Number(process.env.ETH_PRICE_USD)
  return {
    apiKey: process.env.EXPLORER_API_KEY || undefined,
    apiOverrides,
    ethPriceUsd: Number.isFinite(price) && price > 0 ? price : undefined,
  }
}

function analyze(wallet: string): Promise<ContributionReport> {
  return buildReport(wallet, explorerOptions())
}

async function readBody(req: Request): Promise<{ wallet: Address } | Response> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return fail(400, 'Body phải là JSON.')
  }
  const wallet = (body as { wallet?: unknown } | null)?.wallet
  if (typeof wallet !== 'string' || !isAddress(wallet)) return fail(400, 'Địa chỉ ví không hợp lệ.')
  return { wallet: getAddress(wallet) }
}

async function attest(wallet: Address): Promise<Response> {
  const contract = passportAddress()
  const account = scorerAccount()
  if (!contract) return fail(503, 'Chưa cấu hình PASSPORT_ADDRESS trong .env.')
  if (!account) return fail(503, 'Chưa cấu hình SCORER_PRIVATE_KEY trong .env.')

  const client = publicClient()
  const chainId = targetChainId()
  const code = await client.getCode({ address: contract })
  if (!code || code === '0x') return fail(409, 'Không có contract tại PASSPORT_ADDRESS trên chain này.')

  // The contract only accepts signatures from its current signer.
  const onchainSigner = await client.readContract({ address: contract, abi: passportAbi, functionName: 'signer' })
  if (onchainSigner.toLowerCase() !== account.address.toLowerCase()) {
    return fail(409, 'SCORER_PRIVATE_KEY không khớp với signer hiện tại của contract.')
  }

  const report = await analyze(wallet)
  const evidenceJson = stableStringify(report)
  const evidenceHash = keccak256(toHex(evidenceJson))

  const [nonce, current] = await Promise.all([
    client.readContract({ address: contract, abi: passportAbi, functionName: 'nonces', args: [wallet] }),
    client.readContract({ address: contract, abi: passportAbi, functionName: 'getPassport', args: [wallet] }),
  ])
  const now = Math.floor(Date.now() / 1000)
  const issuedAt = Math.max(now, Number(current.issuedAt) + 1)
  const deadline = now + SIGNATURE_TTL_SECONDS

  const message = {
    wallet,
    score: report.score,
    tier: report.tier,
    version: report.scoringVersion,
    gasSpentUsd6: BigInt(report.gasSpentUsd6),
    evidenceHash,
    issuedAt,
    nonce,
    deadline: BigInt(deadline),
  } as const

  const signature = await account.signTypedData({
    domain: { name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId, verifyingContract: contract },
    types: scoreTypes,
    primaryType: 'Score',
    message,
  })

  const response: AttestResponse = {
    payload: {
      wallet,
      score: report.score,
      tier: report.tier,
      version: report.scoringVersion,
      gasSpentUsd6: report.gasSpentUsd6,
      evidenceHash,
      issuedAt: String(issuedAt),
      nonce: nonce.toString(),
      deadline: String(deadline),
    },
    signature,
    report,
    evidenceJson,
  }
  return json(response)
}

export async function handleApi(req: Request, ip: string): Promise<Response | null> {
  const { pathname } = new URL(req.url)
  if (!pathname.startsWith('/api/')) return null

  try {
    if (pathname === '/api/config' && req.method === 'GET') {
      const info = requireChain(targetChainId())
      const account = scorerAccount()
      const config: AppConfig = {
        chainId: info.chainId,
        chainName: info.name,
        passportAddress: passportAddress(),
        scorerAddress: account?.address ?? null,
        scorerConfigured: account !== null,
        scoringAvailable: true,
      }
      return json(config)
    }

    if ((pathname === '/api/analyze' || pathname === '/api/attest') && req.method === 'POST') {
      if (rateLimited(ip)) return fail(429, 'Quá nhiều yêu cầu. Thử lại sau một phút.')
      const parsed = await readBody(req)
      if (parsed instanceof Response) return parsed
      if (pathname === '/api/analyze') return json(await analyze(parsed.wallet))
      return await attest(parsed.wallet)
    }

    return fail(404, 'Không tìm thấy endpoint.')
  } catch (err) {
    if (err instanceof NoActivityError) return fail(422, err.message)
    const message = err instanceof Error ? err.message : 'Lỗi không xác định.'
    return fail(502, message.slice(0, 300))
  }
}
