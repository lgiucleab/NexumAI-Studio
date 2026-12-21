/**
 * Issue and pull request addresses (Phase 4 §6.1.5): GitHub, GitLab, Linear and Jira pages,
 * read from the address alone. GitHub and GitLab titles come from the user's gh or glab
 * (`linkTitleOf` in the API). The Jira routes follow Orca's.
 */

/** What an address points at. */
export type IssueLink = {
  url: string
  /** `#482`, `!9` or `ENG-214`. */
  label: string
  kind: 'issue' | 'pr' | 'ticket'
  /** The title, when the address contains it (Linear). */
  title: string | null
}

const JIRA_KEY = /^[A-Z][A-Z0-9_]*-\d+$/i

/** Reads one address (nothing else around it); null when it is no issue or pull request. */
export function parseLink(text: string): IssueLink | null {
  const typed = text.trim()
  if (!/^https?:\/\/\S+$/i.test(typed) || !URL.canParse(typed)) {
    return null
  }
  const u = new URL(typed)
  // A login in the address would be stored and sent to the agent.
  if (u.username || u.password) {
    return null
  }
  const found = (label: string, kind: IssueLink['kind'], title: string | null = null) => ({
    url: typed,
    label,
    kind,
    title
  })
  const gitlab = /\/-\/(issues|work_items|merge_requests)\/(\d+)(?:\/|$)/.exec(u.pathname)
  if (gitlab) {
    return gitlab[1] === 'merge_requests'
      ? found(`!${gitlab[2]}`, 'pr')
      : found(`#${gitlab[2]}`, 'issue')
  }
  const github = /^\/[^/]+\/[^/]+\/(issues|pull)\/(\d+)(?:\/|$)/.exec(u.pathname)
  if (github) {
    return found(`#${github[2]}`, github[1] === 'pull' ? 'pr' : 'issue')
  }
  const linear = /^\/[^/]+\/issue\/([a-z0-9]+-\d+)(?:\/([^/]+))?/i.exec(u.pathname)
  if (u.hostname === 'linear.app' && linear) {
    const words = linear[2]?.replaceAll('-', ' ')
    return found(
      linear[1].toUpperCase(),
      'ticket',
      words ? words[0].toUpperCase() + words.slice(1) : null
    )
  }
  // Boards and lists keep the open issue in ?selectedIssue=.
  const jira =
    /\/(?:browse|servicedesk\/customer\/portal\/\d+)\/([^/]+)\/*$/i.exec(u.pathname)?.[1] ??
    u.searchParams.get('selectedIssue')
  return jira && JIRA_KEY.test(jira) ? found(jira.toUpperCase(), 'ticket') : null
}
