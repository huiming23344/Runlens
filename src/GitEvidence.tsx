import { useState, useEffect } from 'react'
import { ArrowUpRight, CheckCircle2, GitCommitHorizontal, RefreshCw } from 'lucide-react'
import type { Session, Turn } from './types'
import './git.css'

type Commit = { hash: string; time: number; files: string[]; matches: string[] }
const reasons = {
  unconfigured: '尚未配置仓库。启动本机服务时设置 RUNLENS_GIT_ROOT，指向要核对的本地仓库根目录。',
  mismatch: '本会话的工作目录与指定仓库根目录不一致，未查询提交。请切换到该仓库根目录启动的会话。',
  unverified: '缺少项目目录标识，无法核实仓库归属，未查询提交。',
  empty: '本轮时间范围内没有找到可见提交。未提交的改动不会出现在这里。',
  unknown: '缺少确定的起止时间。请等待任务结束，或选择一轮已完成的任务。',
  unsupported:
    '无法读取此仓库。请检查本机 Git 版本和目录权限。仅支持含普通 .git 目录的 SHA-1 仓库，不支持链接工作树或共享对象库。',
  limited: '本次查询超时或超过文件数量、大小限制。可以选择时间范围更短的任务。',
  error: '暂时无法连接本机服务。请稍后重试。',
}
type Evidence = { demo: boolean; state: keyof typeof reasons | 'ok'; commits: Commit[]; truncated: boolean }
const time = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hourCycle: 'h23' })

export default function GitEvidence({
  session,
  turn,
  inspect,
}: {
  session: Session
  turn: Turn
  inspect: (id: string) => void
}) {
  const [version, reload] = useState(0)
  const [result, set] = useState<Evidence>()
  useEffect(() => {
    const controller = new AbortController()
    set(undefined)
    const url = '/api/git?' + new URLSearchParams({ session: session.id, turn: turn.id })
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const data = await response.json()
        if (!controller.signal.aborted) set(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) set({ demo: false, state: 'error', commits: [], truncated: false })
      })
    return () => controller.abort()
  }, [session.id, turn.id, turn.end, version])

  return (
    <section className="git-proof">
      <div className="git-proof-bar">
        <b>{result?.demo ? '合成提交' : '本轮提交记录'}</b>
        <button disabled={!result} onClick={() => reload((v) => v + 1)}>
          <RefreshCw size={14} />
          重新查询
        </button>
      </div>
      {turn.start > 0 && turn.end != null && turn.end >= turn.start && (
        <div className="git-proof-time">
          {time(turn.start)} 至 {time(turn.end)}
        </div>
      )}
      <p>
        仅时间重合无法证明提交来自这轮任务。按提交时间精确到秒，检查指定仓库当前 HEAD
        可达的历史。相同路径只表示有成功的文件改动记录。
      </p>
      {!result ? (
        <p role="status">查询中…</p>
      ) : result.state !== 'ok' ? (
        <p role="status" className="git-proof-state">
          {reasons[result.state]}
        </p>
      ) : (
        <>
          <div className="git-proof-count">
            {result.commits.length} 条提交 · {new Set(result.commits.flatMap((c) => c.matches)).size}{' '}
            个同路径文件
          </div>
          {result.truncated && (
            <p>结果有省略。最多列出 40 条提交，每条最多 80 个文件，过长或敏感路径已跳过。</p>
          )}
          {result.commits.map((c) => (
            <article key={c.hash}>
              <div className="git-proof-head">
                <GitCommitHorizontal size={18} />
                <code>{c.hash}</code>
                <time>{time(c.time)}</time>
              </div>
              {!c.files.length && <p>此提交没有可展示的文件列表。</p>}
              {c.files.map((path) => (
                <div key={path} className="git-proof-file">
                  <div>
                    {c.matches.includes(path) && <CheckCircle2 size={14} aria-label="同路径" />}
                    {path}
                  </div>
                  {c.matches.includes(path) && (
                    <div className="git-proof-actions">
                      {turn.steps.map(
                        (s, i) =>
                          !s.inferred &&
                          s.status === 'success' &&
                          s.changes?.some((change) => change.path === path) && (
                            <button key={s.id} onClick={() => inspect(s.id)}>
                              查看步骤 {i + 1}
                              <ArrowUpRight size={13} />
                            </button>
                          ),
                      )}
                    </div>
                  )}
                </div>
              ))}
            </article>
          ))}
        </>
      )}
    </section>
  )
}
