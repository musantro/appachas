import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkLocalSecrets(root = '.', stat = lstatSync, uid = process.getuid?.()) {
  for (const name of ['.env', '.env.local']) {
    const file = stat(resolve(root, name), { throwIfNoEntry: false });
    if (!file) continue;
    if (!file.isFile() || file.nlink !== 1) throw new Error(`${name} must be a regular, unlinked file.`);
    // Windows uses NTFS ACLs and does not report POSIX owner permissions.
    if (uid !== undefined && (file.uid !== uid || (file.mode & 0o7177) !== 0)) {
      throw new Error(`${name} must be owned by the current user with mode 0600 or stricter.`);
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) checkLocalSecrets();
