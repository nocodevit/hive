/**
 * Sidebar search, the one rule for Hive and Remote View: a project shows when
 * its name matches or one of its agents' names does; a matching project shows
 * all its agents. Case- and width-insensitive substring (NFKC), so Chinese
 * and full-width input match too. null = no query, show everything.
 *
 * Self-contained on purpose: Remote View serves this function's compiled
 * source to its page (searchScript), so no second copy exists.
 */
export function searchTree(
  q: string,
  projects: Array<{ id: string; name: string }>,
  agents: Array<{ id: string; name: string; projectId: string }>
): { projects: Set<string>; agents: Set<string> } | null {
  const norm = (s: unknown) => String(s ?? '').normalize('NFKC').toLowerCase()
  const needle = norm(q).trim()
  if (!needle) return null
  const hit = (s: string) => norm(s).includes(needle)
  const projectHits = new Set(projects.filter(p => hit(p.name)).map(p => p.id))
  const shownProjects = new Set(projectHits)
  const shownAgents = new Set<string>()
  for (const a of agents) {
    if (projectHits.has(a.projectId) || hit(a.name)) { shownAgents.add(a.id); shownProjects.add(a.projectId) }
  }
  return { projects: shownProjects, agents: shownAgents }
}

/** The page script Remote View serves: window.hiveSearchTree = searchTree. */
export const searchScript = (): string => `window.hiveSearchTree = ${searchTree.toString()};\n`
