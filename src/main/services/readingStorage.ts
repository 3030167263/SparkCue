import { app } from 'electron'
import path from 'node:path'
import { DurableJsonStore } from './durableJsonStore'
import { normalizeReadingSettings, type ReadingSettings } from '../../shared/reading'
export function readingStore(): DurableJsonStore<ReadingSettings> {
  const directory = app.getPath('userData')
  return new DurableJsonStore({ filePath: path.join(directory, 'reading-settings.json'), backupDirectory: path.join(directory, 'reading-backups'), backupPrefix: 'reading',
    normalize: (raw) => ({ value: normalizeReadingSettings(raw), schemaVersion: 1, sourceVersion: 1, migrated: false }), serialize: (value) => JSON.stringify(value, null, 2) })
}
