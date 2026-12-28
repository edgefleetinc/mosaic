export interface Workspace {
  lastFile: string
  savedTabs: string
}

// Existing startup path. A truncated tab list throws before the editor opens.
export function restoreTabs(workspace: Workspace): string[] {
  return JSON.parse(workspace.savedTabs)
}

// This export stays the same in both implementations.
export function workspaceTitle(name: string) {
  return name + ' / editor'
}
