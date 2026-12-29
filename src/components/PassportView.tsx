import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ConnectKitButton } from 'connectkit'
import { ExternalLink, ShieldCheck } from 'lucide-react'
import { useAccount, useReadContract, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from 'wagmi'
import { scoreWallet } from '@/lib/analyze'
import { attestWallet } from '@/lib/api'
import { formatDate, formatUsd6, parseOnchainError, shortAddress, tierColor, tierLabel } from '@/lib/format'
import { passportAbi } from '@/lib/passport'
import type { AppConfig, AttestResponse } from '@/lib/types'
import { buildTxExplorerUrl } from '@/onchain-facts'
import { ReportView } from './ReportView'

function PassportCard({ config, wallet }: { config: AppConfig; wallet: `0x${string}` }) {
  const { data, isLoading } = useReadContract({
    address: config.passportAddress as `0x${string}`,
    abi: passportAbi,
    functionName: 'getPassport',
    args: [wallet],
    chainId: config.chainId,
  })

  if (isLoading) return <div className="card-inner h-40 animate-pulse" />
  const has = data && data.tier !== 0
  return (
    <div className="card-inner p-6">
      <p className="label">Contribution Passport</p>
      {has ? (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="display text-6xl font-semibold tabular-nums">{data.score}</p>
            <p className="text-sm text-[var(--subtle)]">trên 1000</p>
          </div>
          <div className="text-right text-sm">
            <p className="font-semibold" style={{ color: tierColor(data.tier) }}>
              {tierLabel(data.tier)}
            </p>
            <p className="tabular-nums text-[var(--muted)]">Phí gas: {formatUsd6(data.gasSpentUsd6)}</p>
            <p className="tabular-nums text-[var(--muted)]">Cập nhật: {formatDate(data.updatedAt)}</p>
          </div>
        </div>
      ) : (
        <p className="mt-3 text-[var(--muted)]">Ví này chưa có Passport. Tạo hồ sơ bên dưới.</p>
      )}
    </div>
  )
}

export function PassportView({ config }: { config: AppConfig }) {
  const { address, chainId: walletChainId, isConnected } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const { writeContractAsync, data: txHash, isPending: isSigning, reset } = useWriteContract()
  const receipt = useWaitForTransactionReceipt({ hash: txHash, chainId: config.chainId })
  const [signed, setSigned] = useState<AttestResponse | null>(null)

  const preview = useQuery({
    queryKey: ['analyze', address, config.scoringAvailable],
    queryFn: () => scoreWallet(address as string, config.scoringAvailable),
    enabled: isConnected && !!address,
    staleTime: 5 * 60_000,
    retry: false,
  })

  const publish = useMutation({
    mutationFn: async () => {
      if (!address || !config.passportAddress) throw new Error('Chưa sẵn sàng.')
      const result = await attestWallet(address)
      setSigned(result)
      if (walletChainId !== config.chainId) await switchChainAsync({ chainId: config.chainId })
      const p = result.payload
      await writeContractAsync({
        address: config.passportAddress as `0x${string}`,
        abi: passportAbi,
        functionName: 'submitScore',
        chainId: config.chainId,
        args: [
          {
            wallet: p.wallet as `0x${string}`,
            score: p.score,
            tier: p.tier,
            version: p.version,
            gasSpentUsd6: BigInt(p.gasSpentUsd6),
            evidenceHash: p.evidenceHash as `0x${string}`,
            issuedAt: Number(p.issuedAt),
            nonce: BigInt(p.nonce),
            deadline: BigInt(p.deadline),
          },
          result.signature as `0x${string}`,
        ],
      })
    },
  })

  if (!isConnected || !address) {
    return (
      <section className="card mx-auto max-w-xl p-8 text-center">
        <ShieldCheck className="mx-auto mb-4 text-[var(--accent)]" size={36} />
        <h2 className="display text-3xl font-semibold text-balance">Chứng minh bạn là người dùng thật</h2>
        <p className="mx-auto mt-3 max-w-md text-pretty text-[var(--muted)]">
          Kết nối ví để xem phí gas, hoạt động và điểm đóng góp của bạn trên Ethereum, Base, Arbitrum và Arc. Hồ sơ là
          của bạn và không thể chuyển nhượng.
        </p>
        <div className="mt-6 flex justify-center">
          <ConnectKitButton label="Kết nối ví" />
        </div>
      </section>
    )
  }

  const configured = !!config.passportAddress && config.scorerConfigured && config.scoringAvailable
  const busy = publish.isPending || isSigning || receipt.isLoading
  const report = signed?.report ?? preview.data
  let label = 'Tạo hoặc cập nhật Passport'
  if (publish.isPending && !isSigning && !txHash) label = 'Đang tính và ký điểm...'
  if (isSigning) label = 'Xác nhận trong ví...'
  if (receipt.isLoading) label = 'Đang chờ xác nhận...'

  const onPublish = () => {
    reset()
    publish.reset()
    publish.mutate()
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <section className="card space-y-5 p-6 lg:sticky lg:top-6 lg:self-start">
        <div>
          <p className="label">Ví đang kết nối</p>
          <p className="mono mt-1 text-sm">{shortAddress(address)}</p>
        </div>

        {config.passportAddress ? (
          <PassportCard key={receipt.isSuccess ? txHash : 'current'} config={config} wallet={address} />
        ) : (
          <div className="card-inner p-4 text-sm text-[var(--warn)]">
            Contract Passport chưa được triển khai. Đặt PASSPORT_ADDRESS trong .env sau khi bạn triển khai contract.
          </div>
        )}

        <button type="button" className="btn-primary w-full" disabled={!configured || busy || !report} onClick={onPublish}>
          {label}
        </button>
        {!config.scoringAvailable && (
          <p className="text-sm text-[var(--warn)]">
            Bản này không có máy chủ ký điểm. Bạn vẫn xem được điểm tính trực tiếp và Passport đã ghi, nhưng chưa thể ghi hoặc cập nhật Passport.
          </p>
        )}
        {config.scoringAvailable && !config.scorerConfigured && (
          <p className="text-xs text-[var(--warn)]">Chưa cấu hình SCORER_PRIVATE_KEY trên máy chủ chấm điểm.</p>
        )}
        <p className="text-xs text-[var(--subtle)]">
          Bạn trả phí gas khi ghi hồ sơ lên {config.chainName}. Chữ ký điểm có hiệu lực 15 phút.
        </p>

        {publish.isError && <p className="text-sm text-[var(--danger)]">{parseOnchainError(publish.error)}</p>}
        {receipt.isError && <p className="text-sm text-[var(--danger)]">Không xác nhận được giao dịch.</p>}
        {receipt.isSuccess && txHash && (
          <a
            className="inline-flex items-center gap-1 text-sm text-[var(--success)] underline"
            href={buildTxExplorerUrl(config.chainId, txHash)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Passport đã được cập nhật <ExternalLink size={14} />
          </a>
        )}
      </section>

      <section className="card p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="display text-xl font-semibold">Hồ sơ đóng góp</h2>
          {report && (
            <span className="text-sm font-semibold" style={{ color: tierColor(report.tier) }}>
              {report.score} / 1000 · {tierLabel(report.tier)}
            </span>
          )}
        </div>
        {preview.isLoading && !signed && (
          <div className="space-y-3">
            <div className="card-inner h-32 animate-pulse" />
            <div className="card-inner h-24 animate-pulse" />
          </div>
        )}
        {preview.isError && !signed && (
          <div className="space-y-3">
            <p className="text-sm text-[var(--danger)]">{parseOnchainError(preview.error)}</p>
            <button type="button" className="btn-ghost" onClick={() => void preview.refetch()}>
              Thử lại
            </button>
          </div>
        )}
        {report && <ReportView report={report} />}
      </section>
    </div>
  )
}
