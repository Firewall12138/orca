import { readFile } from 'node:fs/promises'
import { writeFileAtomicallyIfUnchanged } from '../filesystem/atomic-file-publication'

// Teto and cross-agent handoffs from different big tasks can target the same branch note.
const writers = new Map<string, Promise<void>>()

export async function updateBranchNote(
  path: string,
  transform: (content: string | null) => string
): Promise<void> {
  const previous = writers.get(path) ?? Promise.resolve()
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const content = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') {
            throw error
          }
          return null
        })
        if (writeFileAtomicallyIfUnchanged(path, content, transform(content))) {
          return
        }
      }
      throw new Error('分支笔记在更新期间发生变化，未覆盖其他修改')
    })
  writers.set(path, next)
  try {
    await next
  } finally {
    if (writers.get(path) === next) {
      writers.delete(path)
    }
  }
}
