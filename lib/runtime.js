/**
 * One process-local handoff between the two rows of this bundle: the Host row
 * owns the board and the panel API, and the preset row (mounted only for
 * sessions in this agent mode) contributes the tools. Node caches this module
 * once per real path, so both rows share the same object.
 */
export const runtime = { board: null }
