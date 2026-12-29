import { useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { getAddress, type Address } from 'viem'
import { usePublicClient } from 'wagmi'
import { scoreWallet } from '@/lib/analyze'
import { formatDate, formatUsd6, parseOnchainError, shortAddress, tierColor, tierLabel } from '@/lib/format'
import { passportAbi } from '@/lib/passport'
import type { AppConfig } from '@/lib/types'
import { buildAddressExplorerUrl } from '@/onchain-facts'

type Mode = 'onchain' | 'live'

interface Row {
  wallet: Address
  score: number
  tier: number
  gasSpentUsd6: bigint
  issuedAt: number
  updatedAt: number
  error?: string
}

const BATCH = 200
const LIVE_LIMIT = 50
const LIVE_CONCURRENCY = 2
const ADDRESS_RE = /0x[a-fA-F0-9]{40}/g

function parseWallets(text: string): Address[] {
  const seen = new Set<string>()
  const out: Address[] = []
  for (const match of text.match(ADDRESS_RE) ?? []) {
    const a = getAddress(match)
    if (!seen.has(a)) {
      seen.add(a)
      out.push(a)
    }
  }
  return out
}

function toCsv(rows: Row[], eligible: (r: Row) => boolean): string {
  const header = 'wallet,score,tier,gas_spent_usd,updated_at,eligible'
  const lines = rows.map((r) =>
    [
      r.wallet,
      r.score,
      r.error ? 'error' : tierLabel(r.tier),
      formatUsd6(r.gasSpentUsd6).replace('$', ''),
      r.updatedAt ? new Date(r.updatedAt * 1000).toISOString() : '',
      eligible(r) ? 'yes' : 'no',
    ].join(','),
  )
  return [header, ...lines].join('\n')
}

export function ProjectDashboard({ config }: { config: AppConfig }) {
  const client = usePublicClient({ chainId: config.chainId })
  const [mode, setMode] = useState<Mode>(config.passportAddress ? 'onchain' : 'live')
  const [text, setText] = useState('')
  const [minScore, setMinScore] = useState(500)
  const [maxAgeDays, setMaxAgeDays] = useState(0)
  const [tierFilter, setTierFilter] = useState<number | 'all'>('all')
  const [asOf, setAsOf] = useState(() => Math.floor(Date.now() / 1000))
  const [rows, setRows] = useState<Row[]>([])
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  const lookup = useMutation({
    mutationFn: async (wallets: Address[]) => {
      setRows([])
      setProgress(null)
      if (mode === 'onchain') {
        if (!client || !config.passportAddress) throw new Error('Chưa cấu hình PASSPORT_ADDRESS.')
        const out: Row[] = []
        for (let i = 0; i < wallets.length; i += BATCH) {
          const chunk = wallets.slice(i, i + BATCH)
          const result = await client.readContract({
            address: config.passportAddress as Address,
            abi: passportAbi,
            functionName: 'getPassports',
            args: [chunk],
          })
          result.forEach((p, idx) =>
            out.push({
              wallet: chunk[idx],
              score: p.score,
              tier: p.tier,
              gasSpentUsd6: p.gasSpentUsd6,
              issuedAt: Number(p.issuedAt),
              updatedAt: Number(p.updatedAt),
            }),
          )
        }
        setRows(out)
        return
      }

      // Live mode: score each wallet from explorer data, a few at a time.
      const list = wallets.slice(0, LIVE_LIMIT)
      setProgress({ done: 0, total: list.length })
      const queue = [...list]
      const results: Row[] = []
      const worker = async () => {
        for (;;) {
          const wallet = queue.shift()
          if (!wallet) return
          let row: Row
          try {
            const r = await scoreWallet(wallet, config.scoringAvailable)
            row = {
              wallet,
              score: r.score,
              tier: r.tier,
              gasSpentUsd6: BigInt(r.gasSpentUsd6),
              issuedAt: r.generatedAt,
              updatedAt: r.generatedAt,
            }
          } catch (err) {
            row = { wallet, score: 0, tier: 0, gasSpentUsd6: 0n, issuedAt: 0, updatedAt: 0, error: parseOnchainError(err) }
          }
          results.push(row)
          setRows([...results])
          setProgress({ done: results.length, total: list.length })
        }
      }
      await Promise.all(Array.from({ length: LIVE_CONCURRENCY }, worker))
    },
    onSuccess: () => setAsOf(Math.floor(Date.now() / 1000)),
  })

  const wallets = useMemo(() => parseWallets(text), [text])

  // Mirrors FarmProofPassport.isEligible: a record exists, tier is not SuspectedSybil, score and freshness pass.
  const isEligible = (r: Row) => {
    if (r.error || r.tier === 0 || r.tier === 3 || r.score < minScore) return false
    if (maxAgeDays === 0) return true
    return asOf - r.issuedAt <= maxAgeDays * 86_400
  }

  const counts = useMemo(() => {
    const c: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }
    for (const r of rows) c[r.tier] = (c[r.tier] ?? 0) + 1
    return c
  }, [rows])

  const visible = rows.filter((r) => tierFilter === 'all' || r.tier === tierFilter)
  const eligibleCount = rows.filter(isEligible).length
  const overLimit = mode === 'live' && wallets.length > LIVE_LIMIT
  const canRun = wallets.length > 0 && !lookup.isPending && (mode === 'live' || !!config.passportAddress)

  const exportCsv = () => {
    const blob = new Blob([toCsv(visible, isEligible)], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'farmproof-wallets.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <section className="card p-6">
        <h2 className="display text-2xl font-semibold">Phân loại ví cho dự án</h2>
        <div className="mt-4 inline-flex gap-1 rounded-2xl border border-[var(--border)] bg-white/5 p-1" role="group" aria-label="Nguồn dữ liệu">
          {(
            [
              ['onchain', 'Đọc Passport onchain'],
              ['live', 'Chấm điểm trực tiếp'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id)
                setRows([])
                setProgress(null)
              }}
              className="min-h-[44px] rounded-xl px-4 text-sm font-medium"
              style={mode === id ? { background: 'var(--accent)', color: '#0d1b2f' } : { color: 'var(--muted)' }}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-[var(--muted)]">
          {mode === 'onchain'
            ? `Đọc Passport đã được ghi trên ${config.chainName}. Nhanh, kiểm chứng được, nhưng chỉ có ví đã tạo hồ sơ.`
            : `Tính điểm từ lịch sử giao dịch công khai, kể cả ví chưa có Passport. Tối đa ${LIVE_LIMIT} ví mỗi lần.`}
        </p>
        <textarea
          className="mono mt-4 h-36 w-full resize-y rounded-2xl border border-[var(--border)] bg-white/5 p-4 text-sm outline-none focus:border-[var(--accent)]"
          placeholder="0x... (mỗi ví một dòng hoặc ngăn bằng dấu phẩy)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Danh sách ví"
        />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="btn-primary" disabled={!canRun} onClick={() => lookup.mutate(wallets)}>
            {lookup.isPending
              ? progress
                ? `Đang chấm ${progress.done}/${progress.total}...`
                : 'Đang đọc...'
              : `Kiểm tra ${Math.min(wallets.length, mode === 'live' ? LIVE_LIMIT : wallets.length)} ví`}
          </button>
          {overLimit && <span className="text-sm text-[var(--warn)]">Chỉ {LIVE_LIMIT} ví đầu tiên được chấm.</span>}
          {mode === 'onchain' && !config.passportAddress && (
            <span className="text-sm text-[var(--warn)]">Contract Passport chưa được triển khai. Dùng chế độ chấm điểm trực tiếp.</span>
          )}
          {lookup.isError && <span className="text-sm text-[var(--danger)]">{parseOnchainError(lookup.error)}</span>}
        </div>
      </section>

      {rows.length > 0 && (
        <section className="card space-y-5 p-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ['Đủ điều kiện', eligibleCount, 'var(--accent)'],
              ['Người dùng thật', counts[1], tierColor(1)],
              ['Hỗn hợp', counts[2], tierColor(2)],
              ['Nghi Sybil', counts[3], tierColor(3)],
              [mode === 'onchain' ? 'Chưa có hồ sơ' : 'Không chấm được', counts[0], tierColor(0)],
            ].map(([k, v, color]) => (
              <div key={k as string} className="card-inner p-3">
                <p className="label">{k}</p>
                <p className="display mt-1 text-2xl tabular-nums" style={{ color: color as string }}>
                  {v}
                </p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-end gap-4">
            <label className="text-sm">
              <span className="label block">Điểm tối thiểu</span>
              <input
                type="number"
                min={0}
                max={1000}
                value={minScore}
                onChange={(e) => setMinScore(Math.max(0, Math.min(1000, Number(e.target.value) || 0)))}
                className="mt-1 h-11 w-28 rounded-xl border border-[var(--border)] bg-white/5 px-3 tabular-nums outline-none focus:border-[var(--accent)]"
              />
            </label>
            <label className="text-sm">
              <span className="label block">Điểm không quá (ngày, 0 = bỏ qua)</span>
              <input
                type="number"
                min={0}
                value={maxAgeDays}
                onChange={(e) => setMaxAgeDays(Math.max(0, Number(e.target.value) || 0))}
                className="mt-1 h-11 w-28 rounded-xl border border-[var(--border)] bg-white/5 px-3 tabular-nums outline-none focus:border-[var(--accent)]"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {(['all', 1, 2, 3, 0] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTierFilter(t)}
                  className="btn-ghost"
                  style={tierFilter === t ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
                >
                  {t === 'all' ? 'Tất cả' : tierLabel(t)}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost ml-auto inline-flex items-center gap-2" onClick={exportCsv}>
              <Download size={16} /> Xuất CSV
            </button>
          </div>

          <div className="card-inner overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="label">
                  <th className="p-3 font-medium">Ví</th>
                  <th className="p-3 text-right font-medium">Điểm</th>
                  <th className="p-3 font-medium">Hạng</th>
                  <th className="p-3 text-right font-medium">Phí gas</th>
                  <th className="p-3 font-medium">Cập nhật</th>
                  <th className="p-3 font-medium">Airdrop</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const empty = r.tier === 0 || !!r.error
                  return (
                    <tr key={r.wallet} className="border-t border-[var(--border)]">
                      <td className="mono p-3">
                        <a
                          className="underline decoration-white/20 hover:decoration-white"
                          href={buildAddressExplorerUrl(config.chainId, r.wallet)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {shortAddress(r.wallet)}
                        </a>
                      </td>
                      <td className="p-3 text-right tabular-nums">{empty ? '-' : r.score}</td>
                      <td className="p-3" style={{ color: r.error ? 'var(--danger)' : tierColor(r.tier) }}>
                        {r.error ?? tierLabel(r.tier)}
                      </td>
                      <td className="p-3 text-right tabular-nums">{empty ? '-' : formatUsd6(r.gasSpentUsd6)}</td>
                      <td className="p-3 tabular-nums">{empty ? '-' : formatDate(r.updatedAt)}</td>
                      <td className="p-3">{isEligible(r) ? 'Đủ điều kiện' : 'Không'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {mode === 'live' && (
            <p className="text-xs text-[var(--subtle)]">
              Điểm trực tiếp chưa được ký và không ghi lên chain. Nó dùng cùng công thức với Passport.
            </p>
          )}
        </section>
      )}
    </div>
  )
}
