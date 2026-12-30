// @ts-check

/** @param {any} node @param {string} id */
export function findLayoutNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findLayoutNode(child, id);
    if (found) return found;
  }
  return null;
}

/** @param {any[] | null | undefined} allPanes */
export function indexPanesByTab(allPanes) {
  /** @type {Map<string, any[]>} */
  const byTab = new Map();
  for (const pane of allPanes ?? []) {
    let list = byTab.get(pane.tab);
    if (!list) {
      list = [];
      byTab.set(pane.tab, list);
    }
    list.push(pane);
  }
  return byTab;
}

/** @param {Map<string, any[]>} byTab @param {string} tabId */
export function primaryTabPane(byTab, tabId) {
  const list = byTab.get(tabId);
  if (!list?.length) return null;
  for (const pane of list) {
    if (pane.program?.agent) return pane;
  }
  return list[0];
}
