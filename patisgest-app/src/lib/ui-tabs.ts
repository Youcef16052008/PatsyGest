/** Pure WAI-ARIA roving-tabindex keyboard navigation for horizontal tabs. */
export interface TabCandidate { id: string; disabled?: boolean }
export type TabKey = "ArrowRight" | "ArrowLeft" | "Home" | "End" | string;

export function resolveNextTabId(
  tabs: readonly TabCandidate[], currentId: string, key: TabKey, dir: "ltr" | "rtl" = "ltr",
): string | null {
  const enabled = tabs.filter((tab) => !tab.disabled);
  if (!enabled.length) return null;
  if (key === "Home") return enabled[0].id;
  if (key === "End") return enabled[enabled.length - 1].id;
  const forward = (dir === "ltr" && key === "ArrowRight") || (dir === "rtl" && key === "ArrowLeft");
  const backward = (dir === "ltr" && key === "ArrowLeft") || (dir === "rtl" && key === "ArrowRight");
  if (!forward && !backward) return null;
  const index = enabled.findIndex((tab) => tab.id === currentId);
  if (index < 0) return enabled[0].id;
  return enabled[(index + (forward ? 1 : -1) + enabled.length) % enabled.length].id;
}
