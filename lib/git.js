/**
 * Git plumbing for the OmniAgent flow: per-ticket worktrees, a dedicated
 * integration worktree, and an all-or-nothing merge. Every command runs with
 * an explicit repository or worktree directory, so the plugin never depends on
 * the process working directory.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** A failed git command, retaining stderr for the model-facing message. */
export class GitError extends Error {
  /**
   * @param args - git arguments that failed.
   * @param stderr - git stderr.
   */
  constructor(args, stderr) {
    super(`git ${args.join(' ')} failed: ${stderr.trim()}`)
    this.name = 'GitError'
    this.stderr = stderr
  }
}

/**
 * Run git without a shell.
 * @param cwd - repository or worktree directory.
 * @param args - git arguments.
 * @returns trimmed stdout.
 */
export function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    throw new GitError(args, String(error.stderr ?? error.message ?? ''))
  }
}

/** Absolute top-level directory of the repository containing `dir`, if any. */
export function toplevel(dir) {
  try {
    return git(dir, ['rev-parse', '--show-toplevel'])
  } catch {
    return undefined
  }
}

/**
 * Keep the plugin's working directory out of the repository status. Ticket
 * worktrees live under `<repo>/.omniagent`, so the main checkout must neither
 * report nor commit that directory. The pattern goes to the local
 * `.git/info/exclude` (shared by linked worktrees), never the tracked
 * `.gitignore`, because it is this plugin's own bookkeeping.
 * @param repo - repository the worktree is created from.
 */
export function ensureExcluded(repo) {
  try {
    const common = git(repo, ['rev-parse', '--git-common-dir'])
    const info = join(resolve(repo, common), 'info')
    const file = join(info, 'exclude')
    const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
    if (current.split('\n').some((line) => line.trim() === '.omniagent/')) return
    mkdirSync(info, { recursive: true })
    appendFileSync(file, `${current === '' || current.endsWith('\n') ? '' : '\n'}.omniagent/\n`)
  } catch {
    // A repository that cannot be inspected will fail its own worktree add
    // with a clearer error; excluding stays best effort.
  }
}

/** Whether `branch` exists locally. */
export function branchExists(repo, branch) {
  try {
    git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    return true
  } catch {
    return false
  }
}

/** Resolve one revision to its commit id, or throw. */
export function revParse(repo, rev) {
  return git(repo, ['rev-parse', rev])
}

/**
 * Create a branch and its working directory off the integration branch.
 * @param spec - repo, worktree root, branch, base revision, and target path.
 * @returns the absolute worktree path.
 */
export function createWorktree(spec) {
  ensureExcluded(spec.repo)
  mkdirSync(spec.worktreeRoot, { recursive: true })
  if (branchExists(spec.repo, spec.branch)) {
    git(spec.repo, ['worktree', 'add', spec.path, spec.branch])
  } else {
    git(spec.repo, ['worktree', 'add', '-b', spec.branch, spec.path, spec.base])
  }
  return spec.path
}

/** Remove one worktree registration and its directory. */
export function removeWorktree(repo, path) {
  if (!existsSync(path)) {
    try {
      git(repo, ['worktree', 'prune'])
    } catch { /* nothing to prune */ }
    return
  }
  try {
    git(repo, ['worktree', 'remove', '--force', path])
  } catch {
    git(repo, ['worktree', 'prune'])
  }
}

/**
 * Path of the worktree that currently has `branch` checked out, or null.
 * A branch can only be checked out once, which is what makes `worktree add`
 * fail when the integration branch is still live in the main checkout.
 * @param repo - repository to inspect.
 * @param branch - branch name without the refs/heads prefix.
 * @returns the holder's path, or null when no worktree holds it.
 */
export function worktreeHolding(repo, branch) {
  try {
    let path = null
    for (const line of git(repo, ['worktree', 'list', '--porcelain']).split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length)
      else if (line === `branch refs/heads/${branch}`) return path
    }
  } catch { /* an unreadable worktree list is not worth a second error */ }
  return null
}

/**
 * Ensure the integration worktree exists on the integration branch.
 * @param spec - repo, worktree root, branch, and its path.
 * @returns the worktree path.
 */
export function ensureIntegrationWorktree(spec) {
  if (existsSync(join(spec.path, '.git'))) return spec.path
  ensureExcluded(spec.repo)
  mkdirSync(spec.worktreeRoot, { recursive: true })
  if (!branchExists(spec.repo, spec.branch)) {
    git(spec.repo, ['branch', spec.branch, revParse(spec.repo, 'HEAD')])
  }
  try {
    git(spec.repo, ['worktree', 'add', spec.path, spec.branch])
    return spec.path
  } catch (first) {
    // A registration left behind by a crashed run blocks its own path; prune the
    // stale entries and retry once before calling this a real conflict.
    try {
      git(spec.repo, ['worktree', 'prune'])
    } catch { /* nothing to prune */ }
    try {
      git(spec.repo, ['worktree', 'add', spec.path, spec.branch])
      return spec.path
    } catch {
      const holder = worktreeHolding(spec.repo, spec.branch)
      if (holder === null) throw first
      throw new GitError(
        ['worktree', 'add', spec.path, spec.branch],
        `branch ${spec.branch} is already checked out in ${holder}. `
          + `Move that checkout to another branch, or drop the worktree `
          + `(git -C ${spec.repo} worktree remove --force ${holder}), then retry`,
      )
    }
  }
}

/**
 * Merge one ticket branch with a real merge commit, or leave the integration
 * branch exactly as it was.
 * @param spec - integration worktree, branch, and commit message.
 * @returns the new head commit on success, or the abort reason.
 */
export function mergeBranch(spec) {
  const before = revParse(spec.worktree, 'HEAD')
  try {
    // A previous interrupted attempt must not lend its dirty index to this one.
    git(spec.worktree, ['merge', '--abort'])
  } catch { /* no merge in progress */ }
  const dirty = git(spec.worktree, ['status', '--porcelain'])
  if (dirty !== '') throw new GitError(['status'], 'integration worktree is not clean')
  try {
    git(spec.worktree, ['merge', '--no-ff', '--no-edit', '-m', spec.message, spec.branch])
    return { ok: true, commit: revParse(spec.worktree, 'HEAD'), previous: before }
  } catch (error) {
    try {
      git(spec.worktree, ['merge', '--abort'])
    } catch { /* the merge never started, so there is nothing to abort */ }
    const after = revParse(spec.worktree, 'HEAD')
    return {
      ok: false,
      previous: before,
      head: after,
      unchanged: after === before,
      reason: error instanceof GitError ? error.stderr.trim() : String(error),
    }
  }
}

/**
 * Commit whatever the developer left in its worktree, so a branch always holds
 * the work a submission describes. An already-clean worktree is left alone.
 * @param spec - worktree directory and commit message.
 * @returns whether a commit was created and the branch head after it.
 */
export function commitWorktree(spec) {
  const dirty = git(spec.worktree, ['status', '--porcelain'])
  if (dirty === '') return { committed: false, commit: revParse(spec.worktree, 'HEAD') }
  git(spec.worktree, ['add', '-A'])
  git(spec.worktree, ['commit', '-q', '-m', spec.message])
  return { committed: true, commit: revParse(spec.worktree, 'HEAD') }
}

/** Commits on `branch` that `base` does not have, oldest first. */
export function commitsAhead(repo, base, branch) {
  const out = git(repo, ['rev-list', '--reverse', `${base}..${branch}`])
  return out === '' ? [] : out.split('\n')
}

/** Full commit id of one worktree's current HEAD. */
export function headOf(worktree) {
  return revParse(worktree, 'HEAD')
}

/**
 * Diff summary between the integration branch and one ticket branch.
 * @param spec - worktree to run in, base revision, and branch.
 * @returns shortstat text and the changed file list.
 */
export function diffStat(spec) {
  const range = `${spec.base}..${spec.branch}`
  const stat = git(spec.worktree, ['diff', '--stat', range])
  const files = git(spec.worktree, ['diff', '--name-only', range]).split('\n').filter((line) => line !== '')
  return { stat, files }
}

/** Merge-base of two revisions, or throw. */
export function mergeBase(repo, a, b) {
  return git(repo, ['merge-base', a, b])
}

/** Log subjects between two revisions, newest first. */
export function log(repo, range) {
  return git(repo, ['log', '--pretty=%h %s', range]).split('\n').filter((line) => line !== '')
}
