/**
 * Package root: the Host half of OmniAgent. The client module system only scans
 * package-root rows, so the board host lives here and the agent-mode tools live
 * on the `./tools` subpath that the preset mounts.
 */
export { apply, inject, name } from './service.js'
