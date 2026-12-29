import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Link2, Search } from 'lucide-react'
import { getAddress, isAddress } from 'viem'
import { scoreWallet } from '@/lib/analyze'
import { parseOnchainError, shortAddress, tierColor, tierLabel } from '@/lib/format'
import { getShareBase } from '@/lib/share'
import type { AppConfig } from '@/lib/types'
import { ReportView } from './ReportView'

const initialWallet = () => {
  const w = new URLSearchParams(window.location.search).get('w') ?? ''
  return isAddress(w) ? getAddress(w) : ''
}

export function WalletChecker({ config }: { config: AppConfig }) {
  const [input, setInput] = useState(initialWallet)
  const [wallet, setWallet] = useState(initialWallet)
  const [shareBase, setShareBase] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  // Resolve once on mount so the copy click keeps its user activation (Safari).
  useEffect(() => {
    void getShareBase().then(setShareBase)
  }, [])

  const valid = isAddress(input)
  const report = useQuery({
    queryKey: ['check', wallet, config.scoringAvailable],
    queryFn: () => scoreWallet(wallet, config.scoringAvailable),
    enabled: !!wallet,
    staleTime: 5 * 60_000,
    retry: false,
  })

  const submit = () => {
    if (!valid) return
    const a = getAddress(input)
    setWallet(a)
    const url = new URL(window.location.href)
    url.searchParams.set('w', a)
    window.history.replaceState(null, '', url)
  }

  const copy = async () => {
    if (!shareBase || !wallet) return
    await navigator.clipboard.writeText(`${shareBase}/?w=${wallet}`)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className="card p-6">
        <h2 className="display text-2xl font-semibold">Kiểm tra bất kỳ ví nào</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Xem điểm đóng góp, phí gas và dấu hiệu Sybil của một ví công khai. Không cần kết nối ví.
        </p>
        <form
          className="mt-4 flex flex-wrap gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            className="mono h-12 min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-white/5 px-4 text-sm outline-none focus:border-[var(--accent)]"
            placeholder="0x..."
            value={input}
            onChange={(e) => setInput(e.target.value.trim())}
            aria-label="Địa chỉ ví"
          />
          <button type="submit" className="btn-primary inline-flex items-center gap-2" disabled={!valid || report.isFetching}>
            <Search size={16} /> {report.isFetching ? 'Đang đọc...' : 'Kiểm tra'}
          </button>
        </form>
        {input && !valid && <p className="mt-2 text-sm text-[var(--danger)]">Địa chỉ ví không hợp lệ.</p>}
      </section>

      {wallet && (
        <section className="card p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="label">Ví</p>
              <p className="mono text-sm">{shortAddress(wallet)}</p>
            </div>
            {report.data && (
              <div className="text-right">
                <p className="display text-4xl font-semibold tabular-nums">{report.data.score}</p>
                <p className="text-sm font-semibold" style={{ color: tierColor(report.data.tier) }}>
                  {tierLabel(report.data.tier)}
                </p>
              </div>
            )}
          </div>

          {report.isLoading && <div className="card-inner h-40 animate-pulse" />}
          {report.isError && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--danger)]">{parseOnchainError(report.error)}</p>
              <button type="button" className="btn-ghost" onClick={() => void report.refetch()}>
                Thử lại
              </button>
            </div>
          )}
          {report.data && (
            <div className="space-y-4">
              <ReportView report={report.data} />
              <button type="button" className="btn-ghost inline-flex items-center gap-2" disabled={!shareBase} onClick={() => void copy()}>
                {copied ? <Check size={16} /> : <Link2 size={16} />} {copied ? 'Đã sao chép' : 'Sao chép link chia sẻ'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
