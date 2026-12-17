import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { BoardError } from './board.js'

/** The three document kinds of one work package. */
export const DOC_KINDS = ['requirement', 'design', 'test']

const PREFIX = { requirement: 'R', design: 'D', test: 'T' }

/**
 * Validate a document kind.
 * @param doc - claimed kind.
 * @returns the kind when valid.
 */
export function docKind(doc) {
  if (!DOC_KINDS.includes(doc)) {
    throw new BoardError('doc-invalid', `doc must be one of ${DOC_KINDS.join(', ')}`)
  }
  return doc
}

/**
 * Absolute path of one epic document. The directory is repository-local so the
 * documents travel with the code and never depend on the host's home directory.
 * @param repo - absolute repository root.
 * @param epicId - epic id.
 * @param doc - document kind.
 * @returns absolute file path.
 */
export function docPath(repo, epicId, doc) {
  if (typeof repo !== 'string' || repo.trim() === '') {
    throw new BoardError('repo-required', 'a repository is required to store epic documents')
  }
  return join(repo, '.omniagent', 'specs', epicId, `${docKind(doc)}.md`)
}

/** SHA-256 of document text, used as the immutability stamp. */
export function sha256(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

/**
 * Write one document atomically: temp file in the same directory, then rename.
 * @param path - destination file.
 * @param content - UTF-8 document text.
 * @returns path and content hash.
 */
export function writeDocFile(path, content) {
  const directory = dirname(path)
  mkdirSync(directory, { recursive: true })
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temporary, content, 'utf8')
    renameSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw new BoardError('doc-write-failed', `could not write ${path}: ${String(error?.message ?? error)}`)
  }
  return { path, sha256: sha256(content) }
}

/**
 * Read one document, refusing a missing file so callers never compare against
 * an empty string.
 * @param path - document file.
 * @returns document text.
 */
export function readDocFile(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    throw new BoardError('doc-missing', `the document ${path} is missing; restore it or ask the lead to redesign`)
  }
}

/**
 * Extract stable item ids (`R1`, `D2`, `T3`, ...) from level-2 and level-3
 * headings. Duplicate ids make the document ambiguous and are refused.
 * @param content - document text.
 * @param doc - document kind.
 * @returns ids in document order.
 */
export function docIds(content, doc) {
  const kind = docKind(doc)
  const pattern = new RegExp(`^#{2,3}\\s+(${PREFIX[kind]}\\d+)\\b`, 'gm')
  const ids = []
  const seen = new Set()
  for (const match of String(content ?? '').matchAll(pattern)) {
    const id = match[1]
    if (seen.has(id)) {
      throw new BoardError('doc-id-duplicate', `${kind} document repeats the id ${id}`)
    }
    seen.add(id)
    ids.push(id)
  }
  return ids
}

/**
 * Verify that a document still has the hash a ticket or epic recorded. Any
 * direct file edit invalidates the contract and is reported, never ignored.
 * @param ref - recorded document metadata with sha256.
 * @param content - current document text.
 * @returns true when intact.
 */
export function verifyDoc(ref, content) {
  if (ref?.sha256 !== undefined && ref.sha256 !== sha256(content)) {
    throw new BoardError(
      'doc-modified',
      'the document changed on disk after it was confirmed; restore the confirmed content or let the lead redesign',
    )
  }
  return true
}
