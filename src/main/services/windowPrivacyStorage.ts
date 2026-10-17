import { app } from 'electron'
import path from 'node:path'
import { DurableJsonStore } from './durableJsonStore'
import { normalizeWindowPrivacy, type WindowPrivacySettings } from '../../shared/windowPrivacy'

export function windowPrivacyStore(): DurableJsonStore<WindowPrivacySettings> {
  const directory = app.getPath('userData')
  return new DurableJsonStore({ filePath: path.join(directory, 'window-privacy.json'), backupDirectory: path.join(directory, 'window-privacy-backups'), backupPrefix: 'window-privacy',
    normalize: (raw) => ({ value: normalizeWindowPrivacy(raw), schemaVersion: 1, sourceVersion: 1, migrated: false }), serialize: (value) => JSON.stringify(value, null, 2) })
}
