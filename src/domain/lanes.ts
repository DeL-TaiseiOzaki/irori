/**
 * Vault lanes (ADR 089): the vaults of a workspace shown side by side, each by
 * its scope ID, left to right. The focused lane's vault is the vault on show.
 */

/** At most three lanes: each keeps room for a page or a conversation. */
export const laneLimit = 3;

/** What a vault dragged from the rail carries: its scope ID. */
export const vaultDragType = 'application/x-irori-vault';

/** What a lane shows of its vault, each part on or off (ADR 089 D2). */
export type LaneParts = { files: boolean; page: boolean; agents: boolean };

/** A vault opens with its files, its agent, and the page of what is open (ADR 113 decision 9). */
export const firstParts: LaneParts = { files: true, page: true, agents: true };

/**
 * A workspace's lanes as this device last showed them, to open it with again:
 * the lanes left to right, the focused one's vault, and what each other lane showed.
 */
export type KeptLanes = { lanes: string[]; focus: string; parts?: Record<string, LaneParts> };

/** What is kept of the lanes on show: the focused lane shows the window's own folds. */
export function keptLanes(
  lanes: string[],
  focus: string,
  parts: Record<string, LaneParts>,
): KeptLanes {
  const others = lanes.filter((id) => id !== focus && parts[id]);
  return {
    lanes,
    focus,
    ...(others.length && { parts: Object.fromEntries(others.map((id) => [id, parts[id]])) }),
  };
}

/**
 * Where a workspace opens from what was kept of it: the lanes among the vaults it
 * still holds, and the focused vault, if it is still one of them.
 */
export function lanesToOpen(kept: KeptLanes | undefined, scopeIds: string[]) {
  if (!kept) return undefined;
  const lanes = lanesOn(kept.lanes, kept.focus, scopeIds);
  const focus = scopeIds.includes(kept.focus) ? kept.focus : undefined;
  const parts = Object.fromEntries(
    Object.entries(kept.parts ?? {}).filter(([id]) => lanes.includes(id) && id !== focus),
  );
  return { lanes: focus && lanes.length > 1 ? lanes : undefined, focus, parts };
}

/**
 * The lanes on show: `lanes` while it holds the vault on show and another of
 * the workspace's vaults, or else the vault on show alone.
 */
export function lanesOn(lanes: string[] | undefined, active?: string, workspace?: string[]) {
  if (!active) return [];
  const kept = (lanes ?? []).filter(
    (id, index, all) => all.indexOf(id) === index && (!workspace || workspace.includes(id)),
  );
  return kept.length > 1 && kept.includes(active) ? kept.slice(0, laneLimit) : [active];
}

/**
 * Adds a vault's lane beside another, on its left or right; a vault that has a
 * lane already, or a fourth lane, leaves the lanes as they are.
 */
export function addLane(
  lanes: string[],
  scopeId: string,
  beside: string,
  side: 'left' | 'right',
): string[] {
  if (lanes.includes(scopeId) || lanes.length >= laneLimit) return lanes;
  const at = lanes.indexOf(beside);
  const index = at < 0 ? lanes.length : side === 'left' ? at : at + 1;
  return [...lanes.slice(0, index), scopeId, ...lanes.slice(index)];
}

/** Closes a lane; the vault on show after it, if it was the focused one, is its neighbour. */
export function closeLane(lanes: string[], scopeId: string, focused?: string) {
  const at = lanes.indexOf(scopeId);
  const left = lanes.filter((id) => id !== scopeId);
  const focus =
    focused === scopeId ? left[Math.max(0, Math.min(at - 1, left.length - 1))] : focused;
  return { lanes: left, focus };
}

/**
 * The vault that came on show without a lane of its own (from the rail, a search,
 * a link) takes the place of the lane that had the focus.
 */
export function showInLanes(lanes: string[], before: string | undefined, scopeId: string) {
  if (lanes.includes(scopeId)) return lanes;
  const at = before ? lanes.indexOf(before) : -1;
  if (at < 0) return [scopeId];
  return lanes.map((id, index) => (index === at ? scopeId : id));
}
