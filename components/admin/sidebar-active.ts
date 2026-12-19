import type { SidebarNavigationEntry, SidebarNavigationItem } from './sidebar-navigation'

interface SidebarActiveLink {
  href: string
  exact?: boolean
  containerOnly?: boolean
  depth?: number
}

function sidebarItemMatch(item: SidebarActiveLink, pathname: string, search: string): { pathLength: number; queryCount: number } | null {
  if (item.containerOnly) return null
  const [path, query = ''] = item.href.split('#')[0].split('?')
  const exactPath = pathname === path
  if (!exactPath && (item.exact || path === '/admin' || !pathname.startsWith(path + '/'))) return null
  const required = new URLSearchParams(query)
  const actual = new URLSearchParams(search)
  // A query describes a view of the list itself, not ownership of its descendants.
  if (required.size && (!exactPath || [...required].some(([key, value]) => actual.get(key) !== value))) return null
  return { pathLength: path.length, queryCount: required.size }
}

/** One visible link wins: path, query specificity, depth, then presentation order. */
export function resolveSidebarActiveLink<T extends SidebarActiveLink>(
  links: readonly T[], pathname: string, search = '',
): T | null {
  let selected: T | null = null
  let best: { pathLength: number; queryCount: number; depth: number } | null = null
  for (const link of links) {
    const match = sidebarItemMatch(link, pathname, search)
    const depth = link.depth ?? 0
    if (match && (!best || match.pathLength > best.pathLength ||
      (match.pathLength === best.pathLength && (match.queryCount > best.queryCount ||
        (match.queryCount === best.queryCount && depth > best.depth))))) {
      selected = link
      best = { ...match, depth }
    }
  }
  return selected
}

/** Descendants can live outside the canonical parent's URL prefix. */
export function sidebarItemContainsActivePath(item: SidebarNavigationItem, pathname: string, search = ''): boolean {
  return sidebarItemMatch(item, pathname, search) !== null
    || (item.subitems || []).some(child => sidebarItemContainsActivePath(child, pathname, search))
}

/** Presentation only: the caller supplies the already filtered tree. */
export function resolveSidebarActiveNavigation(
  navigation: readonly SidebarNavigationEntry[], pathname: string, search = '',
): { item: SidebarNavigationItem | null; openGroups: string[] } {
  const links: (SidebarActiveLink & { item: SidebarNavigationItem; groups: string[] })[] = []
  const visit = (item: SidebarNavigationItem, ancestors: string[], depth: number) => {
    const groups = item.collapsible ? [...ancestors, `item:${item.href}`] : ancestors
    links.push({ href: item.href, exact: item.exact, containerOnly: item.containerOnly, depth, item, groups })
    item.subitems?.forEach(child => visit(child, groups, depth + 1))
  }
  navigation.forEach(entry => {
    if ('children' in entry) entry.children.forEach(child => visit(child, [entry.name], 0))
    else visit(entry, [], 0)
  })
  const selected = resolveSidebarActiveLink(links, pathname, search)
  return { item: selected?.item ?? null, openGroups: selected?.groups ?? [] }
}
