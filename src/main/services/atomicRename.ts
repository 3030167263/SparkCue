import { rename } from 'node:fs/promises'

/** Windows indexers/antivirus can briefly hold a destination. Never unlink the last good file. */
export async function atomicRenameWithRetry(from: string, to: string, operation: typeof rename = rename): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await operation(from, to); return } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error
      await new Promise<void>((resolve) => setTimeout(resolve, 25 * 2 ** attempt))
    }
  }
}
