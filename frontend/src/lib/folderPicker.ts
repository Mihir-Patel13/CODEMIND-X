import { buildZipArchiveFromEntries, type ZipInputEntry } from './zipBuilder'

export interface UploadFilterConfig {
  skippedDirs: Set<string>
  skippedFiles: Set<string>
  allowedExts: Set<string>
}

interface RawCandidate {
  rel: string
  size: number
  priority: number
  readBytes: () => Promise<Uint8Array>
}

interface FSFileHandle {
  kind: 'file'
  name: string
  getFile: () => Promise<File>
}

interface FSDirectoryHandle {
  kind: 'directory'
  name: string
  values: () => AsyncIterable<FSFileHandle | FSDirectoryHandle>
}

type ShowDirectoryPickerFn = (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FSDirectoryHandle>

function isSkippedDir(name: string, skippedDirs: Set<string>): boolean {
  return skippedDirs.has(name) || name.startsWith('.venv')
}

function classifyCandidate(
  rel: string,
  baseName: string,
  size: number,
  config: UploadFilterConfig,
): number | null {
  if (
    !rel ||
    size <= 0 ||
    size > 800_000 ||
    config.skippedFiles.has(baseName) ||
    baseName.endsWith('.min.js') ||
    baseName.endsWith('.tsbuildinfo')
  ) {
    return null
  }
  const dotIdx = rel.lastIndexOf('.')
  const ext = dotIdx >= 0 ? rel.slice(dotIdx).toLowerCase() : ''
  if (!config.allowedExts.has(ext)) {
    return null
  }
  return ext === '.py' || ext === '.pyi' ? 0 : 1
}

async function packCandidatesToZip(
  repoName: string,
  totalWalked: number,
  candidates: RawCandidate[],
): Promise<File> {
  if (totalWalked === 0) {
    throw new Error(
      `Folder "${repoName}" contains 0 files (it may be empty, a Windows shortcut, or un-synced OneDrive files). Select the folder that directly contains your code files, or use Upload .ZIP.`,
    )
  }
  if (candidates.length === 0) {
    throw new Error(
      `Found ${totalWalked} files in "${repoName}", but none matched supported source extensions (.py, .ts, .tsx, .js, .jsx, .json, .md, etc.) under 800 KB.`,
    )
  }

  candidates.sort((a, b) => a.priority - b.priority || a.size - b.size)

  const entries: ZipInputEntry[] = []
  let totalRawBytes = 0
  for (const c of candidates) {
    if (totalRawBytes + c.size > 14_000_000 || entries.length >= 1200) break
    try {
      const data = await c.readBytes()
      totalRawBytes += data.byteLength
      entries.push({ relativePath: c.rel, data })
    } catch {
      // Skip locked/unreadable files without aborting folder upload
    }
  }

  if (entries.length === 0) {
    throw new Error(`Could not read files from "${repoName}". Check folder permissions or OneDrive sync.`)
  }

  const { file } = await buildZipArchiveFromEntries(repoName, entries, 3_800_000)
  return file
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export async function pickFolderZipViaDirectoryApi(
  config: UploadFilterConfig,
  onPicked?: () => void,
): Promise<{ zipFile: File; repoName: string }> {
  const picker = (window as unknown as { showDirectoryPicker: ShowDirectoryPickerFn }).showDirectoryPicker
  const rootHandle = await picker({ mode: 'read' })
  onPicked?.()
  const repoName = rootHandle.name || 'uploaded-folder'
  const candidates: RawCandidate[] = []
  let totalWalked = 0

  const walk = async (dir: FSDirectoryHandle, prefix: string): Promise<void> => {
    for await (const entry of dir.values()) {
      if (entry.kind === 'directory') {
        if (isSkippedDir(entry.name, config.skippedDirs)) continue
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name
        await walk(entry, nextPrefix)
        continue
      }

      totalWalked += 1
      if (totalWalked > 10_000) break
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      try {
        const file = await entry.getFile()
        const priority = classifyCandidate(rel, entry.name, file.size, config)
        if (priority === null) continue
        candidates.push({
          rel,
          size: file.size,
          priority,
          readBytes: async () => new Uint8Array(await file.arrayBuffer()),
        })
      } catch {
        // Ignore individual unreadable entries
      }
    }
  }

  await walk(rootHandle, '')
  const zipFile = await packCandidatesToZip(repoName, totalWalked, candidates)
  return { zipFile, repoName }
}

export async function buildFolderZipFromFileList(
  fileList: FileList,
  config: UploadFilterConfig,
): Promise<File> {
  const candidates: RawCandidate[] = []
  let repoName = 'uploaded-folder'
  let totalWalked = 0

  for (const f of Array.from(fileList)) {
    totalWalked += 1
    const relRaw = f.webkitRelativePath || f.name
    const parts = relRaw.split('/').filter(Boolean)
    if (parts.length > 1) {
      repoName = parts[0]
    }
    if (parts.some((p) => isSkippedDir(p, config.skippedDirs))) continue
    const rel = parts.length > 1 ? parts.slice(1).join('/') : parts[0]
    const baseName = parts[parts.length - 1] || ''
    const priority = classifyCandidate(rel, baseName, f.size, config)
    if (priority === null) continue
    candidates.push({
      rel,
      size: f.size,
      priority,
      readBytes: async () => new Uint8Array(await f.arrayBuffer()),
    })
  }

  return packCandidatesToZip(repoName, totalWalked, candidates)
}
