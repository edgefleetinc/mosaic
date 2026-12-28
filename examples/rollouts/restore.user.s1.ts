import type { Workspace } from './restore'

// Skip the damaged list. Keep it intact for later recovery.
export function restoreTabs(workspace: Workspace): string[] {
  return [workspace.lastFile]
}
