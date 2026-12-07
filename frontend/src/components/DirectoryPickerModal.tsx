import { useEffect, useState } from 'react'
import { Folder, FolderOpen, ArrowUp, X, HardDrive, Home, CornerDownLeft } from 'lucide-react'
import { api } from '../lib/api'
import type { DirectoryBrowseResponse } from '../types/api'

interface DirectoryPickerModalProps {
  open: boolean
  initialPath: string
  onClose: () => void
  onSelect: (path: string) => void
}

export function DirectoryPickerModal({
  open,
  initialPath,
  onClose,
  onSelect,
}: DirectoryPickerModalProps) {
  const [data, setData] = useState<DirectoryBrowseResponse | null>(null)
  const [addressInput, setAddressInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const loadPath = async (path?: string) => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.browseDirs(path)
      setData(res)
      setAddressInput(res.current_path)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to browse directory')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) {
      void loadPath(initialPath || undefined)
    }
  }, [open, initialPath])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 perspective-1000">
      <div className="animate-modal-3d panel-3d w-full max-w-3xl rounded-xl border border-[#24283d] bg-[#10121c] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#1f2336] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-5 w-5 text-violet-400" />
            <h2 className="text-sm font-semibold text-slate-100">Browse Any Folder on Your Computer</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Drives + Quick Locations */}
          <div className="space-y-2">
            {data?.drives && data.drives.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1 text-[11px] font-medium text-slate-400">
                  <HardDrive className="h-3.5 w-3.5 text-sky-400" /> Drives:
                </span>
                {data.drives.map((drv) => (
                  <button
                    key={drv}
                    onClick={() => void loadPath(drv)}
                    className="rounded-md border border-[#252a40] bg-[#0a0c14] px-2.5 py-1 font-mono text-xs text-slate-200 hover:border-sky-500/50 hover:text-sky-300"
                  >
                    {drv}
                  </button>
                ))}
              </div>
            )}

            {data?.quick_locations && data.quick_locations.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="flex items-center gap-1 text-[11px] font-medium text-slate-400 mr-1">
                  <Home className="h-3.5 w-3.5 text-violet-400" /> Quick:
                </span>
                {data.quick_locations.map((loc) => (
                  <button
                    key={loc.path}
                    onClick={() => void loadPath(loc.path)}
                    className="rounded-md border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-200 hover:bg-violet-500/20 transition"
                  >
                    {loc.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Editable Path Jump Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (addressInput.trim()) void loadPath(addressInput.trim())
            }}
            className="flex items-center gap-2 rounded-lg border border-[#24283d] bg-[#08090f] px-3 py-1.5"
          >
            <input
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder="Paste or type any folder path (e.g. C:\Users\...)..."
              className="flex-1 bg-transparent font-mono text-xs text-sky-300 focus:outline-none"
            />
            <button
              type="submit"
              className="flex items-center gap-1 rounded bg-[#181b2a] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#23283d]"
            >
              <CornerDownLeft className="h-3 w-3" /> Go
            </button>
            {data?.parent_path && (
              <button
                type="button"
                onClick={() => void loadPath(data.parent_path!)}
                className="flex items-center gap-1 rounded bg-[#181b2a] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                <ArrowUp className="h-3.5 w-3.5" /> Up
              </button>
            )}
          </form>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Directory List */}
          <div className="max-h-72 overflow-y-auto rounded-lg border border-[#1f2336] bg-[#0a0b12] divide-y divide-[#171a29]">
            {loading ? (
              <div className="p-4 text-center text-xs text-slate-400">Reading folders...</div>
            ) : data?.directories.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                No subdirectories found here — you can still click &ldquo;Scan Current Folder&rdquo; below.
              </div>
            ) : (
              data?.directories.map((dir) => {
                const name = dir.split(/[\\/]/).pop() ?? dir
                return (
                  <div
                    key={dir}
                    className="row-3d flex items-center justify-between px-3 py-2 hover:bg-[#141726] transition"
                  >
                    <button
                      onClick={() => void loadPath(dir)}
                      className="flex items-center gap-2 text-left text-xs font-mono text-slate-200 hover:text-sky-300 flex-1 min-w-0"
                    >
                      <Folder className="h-4 w-4 text-sky-400/80 shrink-0" />
                      <span className="truncate">{name}</span>
                    </button>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => void loadPath(dir)}
                        className="rounded px-2 py-1 text-[11px] text-slate-400 hover:text-slate-100"
                      >
                        Open
                      </button>
                      <button
                        onClick={() => onSelect(dir)}
                        className="rounded border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20"
                      >
                        Scan This
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#1f2336] bg-[#0c0e17] px-5 py-3">
          <span className="font-mono text-[11px] text-slate-500 truncate max-w-md">
            {data?.current_path}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="rounded-lg px-3.5 py-1.5 text-xs text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
            {data?.current_path && (
              <button
                onClick={() => onSelect(data.current_path)}
                className="btn-3d rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:opacity-95"
              >
                Scan Current Folder
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
