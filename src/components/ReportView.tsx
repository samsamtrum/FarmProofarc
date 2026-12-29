import type { ContributionReport } from '@/lib/types'
import { formatUsd } from '@/lib/format'

const FLAG_TEXT: Record<string, string> = {
  repetitive_pattern: 'Một thao tác lặp lại chiếm phần lớn lịch sử',
  activity_burst: 'Phần lớn hoạt động dồn vào vài ngày',
  young_wallet_high_volume: 'Ví mới nhưng có nhiều giao dịch',
}

function flagText(flag: string): string {
  if (FLAG_TEXT[flag]) return FLAG_TEXT[flag]
  if (flag.startsWith('chain_unavailable:')) return `Không đọc được dữ liệu ${flag.split(':')[1]}`
  if (flag.startsWith('truncated:')) return `${flag.split(':')[1]}: chỉ đọc 5.000 giao dịch đầu tiên`
  return flag
}

const BARS: { key: keyof ContributionReport['breakdown']; label: string; max: number }[] = [
  { key: 'longevity', label: 'Thời gian sử dụng', max: 250 },
  { key: 'consistency', label: 'Mức đều đặn', max: 200 },
  { key: 'diversity', label: 'Đa dạng giao thức', max: 150 },
  { key: 'usage', label: 'Sử dụng thực tế', max: 250 },
  { key: 'chains', label: 'Số chain', max: 150 },
]

export function ReportView({ report }: { report: ContributionReport }) {
  const t = report.totals
  return (
    <div className="space-y-4">
      <div className="card-inner p-4">
        <p className="label mb-3">Cấu thành điểm</p>
        <div className="space-y-3">
          {BARS.map((b) => {
            const v = report.breakdown[b.key]
            return (
              <div key={b.key}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="text-[var(--ink-2)]">{b.label}</span>
                  <span className="tabular-nums text-[var(--muted)]">
                    {v} / {b.max}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${Math.min(100, (v / b.max) * 100)}%` }}
                  />
                </div>
              </div>
            )
          })}
          {report.breakdown.penalties > 0 && (
            <div className="flex justify-between text-sm">
              <span className="text-[var(--danger)]">Trừ điểm (hành vi lặp lại)</span>
              <span className="tabular-nums text-[var(--danger)]">-{report.breakdown.penalties}</span>
            </div>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Giao dịch gửi đi', t.outgoingTxCount.toLocaleString('en-US')],
          ['Số ngày hoạt động', `${Math.round(t.spanDays)} ngày`],
          ['Tổng phí gas', formatUsd(t.gasSpentUsd)],
          ['Swap / Bridge', `${t.swapCount} / ${t.bridgeCount}`],
        ].map(([k, v]) => (
          <div key={k} className="card-inner p-3">
            <dt className="label">{k}</dt>
            <dd className="display mt-1 text-xl tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="card-inner overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="label">
              <th className="p-3 font-medium">Chain</th>
              <th className="p-3 text-right font-medium">Giao dịch</th>
              <th className="p-3 text-right font-medium">Swap</th>
              <th className="p-3 text-right font-medium">Bridge</th>
              <th className="p-3 text-right font-medium">Phí gas</th>
            </tr>
          </thead>
          <tbody>
            {report.chains.map((c) => (
              <tr key={c.chainId} className="border-t border-[var(--border)]">
                <td className="p-3">
                  {c.name}
                  {!c.available && <span className="ml-2 text-xs text-[var(--danger)]">không đọc được</span>}
                </td>
                <td className="p-3 text-right tabular-nums">{c.outgoingTxCount}</td>
                <td className="p-3 text-right tabular-nums">{c.swapCount}</td>
                <td className="p-3 text-right tabular-nums">{c.bridgeCount}</td>
                <td className="p-3 text-right tabular-nums">{formatUsd(c.gasSpentUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {report.flags.length > 0 && (
        <ul className="space-y-1 text-sm text-[var(--warn)]">
          {report.flags.map((f) => (
            <li key={f}>{flagText(f)}</li>
          ))}
        </ul>
      )}
      <p className="text-xs text-[var(--subtle)]">
        Phí gas trên Ethereum, Base và Arbitrum được quy đổi theo giá ETH hiện tại, nên chỉ là ước tính. Phân loại swap
        và bridge dựa trên mẫu lệnh gọi hàm phổ biến.
      </p>
    </div>
  )
}
