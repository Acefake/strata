// Bind only to the current snapshot. Filtered lists have no reorder targets.
export function bindContactOrder(
  selector: "[data-sort-provider]" | "[data-sort-group]",
  ids: string[],
  save: (ids: string[]) => Promise<boolean> | undefined,
) {
  let source = "";
  const rows = document.querySelectorAll<HTMLElement>(selector);
  const idOf = (row: HTMLElement) => row.dataset.sortProvider ?? row.dataset.sortGroup ?? "";
  function reset() {
    source = "";
    rows.forEach(row => row.classList.remove("dragging", "drag-over-top", "drag-over-bottom"));
  }
  async function move(id: string, target: number, restoreFocus = false) {
    const from = ids.indexOf(id);
    if (from < 0 || target < 0 || target >= ids.length || from === target) return;
    const next = ids.slice();
    next.splice(from, 1);
    next.splice(target, 0, id);
    await save(next);
    if (restoreFocus && document.activeElement === document.body) {
      Array.from(document.querySelectorAll<HTMLElement>(selector)).find(row => idOf(row) === id)?.focus();
    }
  }
  for (const row of rows) {
    row.tabIndex = 0;
    row.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
    row.addEventListener("keydown", ev => {
      if (ev.target !== row || !ev.altKey || !["ArrowUp", "ArrowDown"].includes(ev.key)) return;
      ev.preventDefault();
      void move(idOf(row), ids.indexOf(idOf(row)) + (ev.key === "ArrowUp" ? -1 : 1), true);
    });
    row.addEventListener("dragstart", ev => {
      if (!ev.dataTransfer || (ev.target as Element).closest("button")) return ev.preventDefault();
      source = idOf(row);
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", source);
      row.classList.add("dragging");
    });
    const before = (ev: DragEvent) => ev.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2;
    row.addEventListener("dragover", ev => {
      if (!source || idOf(row) === source) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      const top = before(ev);
      row.classList.toggle("drag-over-top", top);
      row.classList.toggle("drag-over-bottom", !top);
    });
    row.addEventListener("dragleave", ev => {
      if (!row.contains(ev.relatedTarget as Node | null)) row.classList.remove("drag-over-top", "drag-over-bottom");
    });
    row.addEventListener("drop", ev => {
      if (!source) return;
      ev.preventDefault();
      const index = ids.indexOf(idOf(row));
      const target = index + (before(ev) ? 0 : 1) - (ids.indexOf(source) < index ? 1 : 0);
      const id = source;
      reset();
      if (index >= 0 && id !== idOf(row)) void move(id, target);
    });
    row.addEventListener("dragend", reset);
  }
}
