export interface MosaicContext {
  current(): { user?: string, org?: string }
  onFailure?(tags: Record<string, string>): void | Promise<void>
}
