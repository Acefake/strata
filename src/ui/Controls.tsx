import { memo, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { ListFilter, Pin, PinOff, Trash2, Plus, Search, X, type LucideIcon } from "lucide-react";
import { t } from "../i18n";
import "./controls.css";

type ButtonProps = ComponentProps<"button"> & { icon?: LucideIcon; label?: string };

export function Button({ icon: Icon, label, children, className = "", ...props }: ButtonProps) {
  return <button type="button" className={className} title={label} aria-label={label} {...props}>
    {Icon && <Icon size={18} strokeWidth={1.8} aria-hidden="true"/>}{children}
  </button>;
}

export function Pill({ children }: ComponentProps<"span">) {
  return <span className="ui-pill">{children}</span>;
}

export function TextField(props: ComponentProps<"input">) {
  return <input type="text" autoComplete="off" aria-label={props.placeholder} {...props}/>;
}

type SearchProps = {
  id: string; value: string; placeholder: string; clearId?: string;
  onQuery?: (value: string) => void;
};

export function SearchField({ id, value, placeholder, clearId, onQuery }: SearchProps) {
  const binding = onQuery ? { value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onQuery(e.target.value) }
    : { defaultValue: value };
  return <div className="wx-search-box">
    <Search size={17} strokeWidth={1.8} aria-hidden="true"/>
    <TextField id={id} className="wx-search-input" placeholder={placeholder} {...binding}/>
    {value && <Button id={clearId} icon={X} className="wx-search-clear" label={t("清除搜索")}
      onClick={onQuery ? () => onQuery("") : undefined}/>}
  </div>;
}

export type ColumnProps = {
  onPin: (id: string) => void; onRemove: (providerId: string, uuid: string) => void;
  library: boolean; chat: boolean; recent: boolean; menuOpen: boolean; plusTitle: string;
  query: string; placeholder: string; menu: string;
  body: string | { entries: { id: string; html: string }[]; hitsHtml: string };
};

// Keep native handlers attached when only the context menu changes.
const ListFragment = memo(function ListFragment({ html }: { html: string }) {
  return <div className="contents" dangerouslySetInnerHTML={{ __html: html }}/>;
});

export function ListColumn({ onPin, onRemove, library, chat, recent, menuOpen, plusTitle, query, placeholder, menu, body, revision }: ColumnProps & { revision: number }) {
  const popup = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLElement>();
  useLayoutEffect(() => { setTarget(undefined); }, [revision]);
  useLayoutEffect(() => {
    if (!target) return;
    popup.current?.querySelector("button")?.focus({ preventScroll: true });
    const dismiss = (e: Event) => {
      if (!popup.current?.contains(e.target as Node)) setTarget(undefined);
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [target]);
  function openActions(element: EventTarget, x?: number, y?: number) {
    const row = element instanceof Element && element.closest<HTMLElement>(".wx-chat-row[data-chat-entry-id]");
    const menu = popup.current;
    if (!row || !menu) return false;
    const rect = row.getBoundingClientRect();
    setTarget(row);
    const bounds = menu.parentElement!.getBoundingClientRect();
    menu.style.left = Math.max(rect.left, Math.min(x ?? rect.left, rect.right - 170)) - bounds.left + "px";
    menu.style.top = Math.max(bounds.top, Math.min(y ?? rect.bottom, bounds.bottom - 92)) - bounds.top + "px";
    return true;
  }
  const pinned = target?.dataset.chatPinned === "1";
  return <section className={library ? "wx-library wx-stage" : "middle-column wx-middle-col"}>
    <div className="wx-search-bar" data-wx-drag="1">
      <SearchField id="desktop-search-input" clearId="desktop-search-clear" value={query} placeholder={placeholder}/>
      {chat && <Button id="desktop-chat-sort-toggle-btn" icon={ListFilter} className={"wx-plus-btn wx-sort-toggle-btn" + (recent ? " active" : "")}
        data-chat-sort-toggle="1" aria-pressed={recent} label={t("消息列表排序")}
        title={recent ? t("当前：新消息置前（点击切回固定顺序）") : t("当前：固定顺序，可拖动排序（点击切为新消息置前）")}/>}
      <Button id="desktop-quick-plus-btn" icon={Plus} className={"wx-plus-btn" + (menuOpen ? " active" : "")}
        label={plusTitle} aria-expanded={menuOpen}/>
    </div>
    {menu && <ListFragment key={"menu-" + revision} html={menu}/>}
    <div className="wx-list-scroll account-list"
      onContextMenu={e => {
        if (openActions(e.target, e.clientX, e.clientY)) e.preventDefault();
      }}
      onKeyDown={e => {
        if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && openActions(e.target)) e.preventDefault();
      }}
      onScroll={() => { if (target) setTarget(undefined); }}>
      {typeof body === "string"
        ? <ListFragment key={revision} html={body}/>
        : <div className="wx-chat-list">
            {body.entries.map(entry => <ListFragment key={entry.id} html={entry.html}/>)}
            {body.hitsHtml && <ListFragment key={revision} html={body.hitsHtml}/>}
          </div>}
    </div>
    {chat && <div ref={popup} hidden={!target} className="chat-actions" role="menu"
      onKeyDown={e => {
        if (e.key === "Escape") {
          setTarget(undefined);
          target?.querySelector<HTMLButtonElement>(".wx-chat-name")?.focus();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const items = Array.from(e.currentTarget.querySelectorAll("button"));
          items[(items.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        }
      }}>
      <Button role="menuitem" icon={pinned ? PinOff : Pin} onClick={() => {
        setTarget(undefined);
        if (target?.dataset.chatEntryId) onPin(target.dataset.chatEntryId);
      }}>{pinned ? t("取消置顶") : t("置顶会话")}</Button>
      {target?.dataset.switchUuid && <Button role="menuitem" icon={Trash2} className="danger" onClick={() => {
        setTarget(undefined);
        const { providerId, switchUuid } = target.dataset;
        if (providerId && switchUuid) onRemove(providerId, switchUuid);
      }}>{t("移除该账号")}</Button>}
    </div>}
    {!library && <div key={"resize-" + revision} id="wx-list-resizer" className="wx-col-resizer wx-list-resizer"
      title={t("拖拽缩放账号列表宽度（双击恢复默认，拖至最左收起）")}/>}
  </section>;
}
