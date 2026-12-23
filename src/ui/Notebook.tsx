import { useState } from "react";
import { NotebookText, Pin, Plus, X } from "lucide-react";
import type { NoteRecord } from "../types";
import { Button, Pill, SearchField } from "./Controls";
import { t } from "../i18n";

export type NotebookProps = {
  notes: NoteRecord[];
  enabled: boolean;
  query: string;
  conflicts: string;
  onQuery: (value: string) => void;
  onEdit: (note?: NoteRecord) => void;
  formatTime: (time: number) => string;
};

export function Notebook({ notes, enabled, query, onQuery, conflicts, onEdit, formatTime }: NotebookProps) {
  const [search, setSearch] = useState(query);
  const needle = search.trim().toLowerCase();
  const visible = needle ? notes.filter(n =>
    [n.title, n.content, n.sourceLabel, ...n.tags ?? []].some(v => v?.toLowerCase().includes(needle))
  ) : notes;
  function update(value: string) {
    setSearch(value);
    onQuery(value);
  }
  return <main className="wx-library wx-stage">
    <div className="wx-pools-head-card">
      <div className="wx-library-heading">
        <h1 className="wx-pools-title">{t("全局笔记本")}</h1>
        <span className="wx-pools-sub">{t("{0} 篇笔记", notes.length)}</span>
      </div>
      <Button icon={Plus} className="wx-pill-btn primary" onClick={() => onEdit()}>{t("新建笔记")}</Button>
    </div>
    {conflicts && <div dangerouslySetInnerHTML={{__html: conflicts}}/>}
    <label className={"ai-note-toggle-row" + (enabled ? " is-on" : "")}>
      <span className="ai-note-toggle-text">
        <strong>{t("允许 AI 读写笔记本")}</strong>
        <small>{enabled ? t("所有单聊和群聊中的 AI 都能读取、新建和追加笔记。整篇改写或删除仍需你确认。") : t("AI 无法读取或修改笔记。")}</small>
      </span>
      <input type="checkbox" className="setting-checkbox" data-ai-note-access-toggle="1" defaultChecked={enabled}/>
    </label>
    <div className="wx-search-bar">
      <SearchField id="notebook-search" value={search} onQuery={update} placeholder={t("搜索标题、正文或标签")}/>
    </div>
    <div className="wx-list-scroll wx-note-list">
      {!visible.length && <div className="wx-empty-col wx-note-empty">
        <NotebookText size={28} strokeWidth={1.6} aria-hidden="true" />
        <p>{needle ? t("未找到匹配的笔记") : t("还没有笔记。你也可以把 AI 回复存为笔记。")}</p>
        {needle
          ? <Button icon={X} className="wx-btn" onClick={() => update("")}>{t("清除搜索")}</Button>
          : <Button icon={Plus} className="wx-btn" onClick={() => onEdit()}>{t("新建笔记")}</Button>}
      </div>}
      {visible.map(note => <Button key={note.id} className="wx-note-card" onClick={() => onEdit(note)}>
        <span className="wx-note-card-top">
          <span className="wx-note-title">
            {note.pinned && <Pin size={15} strokeWidth={1.8} aria-label={t("已置顶")}/>}{note.title}
          </span>
          <time className="wx-note-time">{formatTime(note.updatedAtMs)}</time>
        </span>
        <span className="wx-note-preview">{note.content.replace(/\s+/g, " ").trim().slice(0, 90)}</span>
        <span className="wx-note-meta">
          {note.tags?.slice(0, 3).map(tag => <Pill key={tag}>#{tag}</Pill>)}
          {note.sourceLabel && <span className="wx-note-src">{note.sourceLabel}</span>}
        </span>
      </Button>)}
    </div>
  </main>;
}
