import { IconButton } from "./IconButton";
import { Thumbnail } from "./bridge";
import React, { useLayoutEffect, useRef } from "react";
import { X } from "lucide-react";

export function DialogAction({ title, icon, children }) {
  const [open, setOpen] = React.useState(false);
  const close = () => setOpen(false);
  const trigger = {
    "aria-haspopup": "dialog" as const,
    onClick: () => setOpen(true),
  };
  return (
    <>
      {icon ? (
        <IconButton icon={icon} label={title} {...trigger} />
      ) : (
        <button type="button" {...trigger}>
          {title}
        </button>
      )}
      {open && (
        <ToolDialog title={title} close={close}>
          {typeof children === "function" ? children(close) : children}
        </ToolDialog>
      )}
    </>
  );
}

export function ToolDialog({ title, close, children }) {
  const titleId = React.useId();
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="toolDialog"
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== ref.current) return;
        const r = ref.current.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          close();
      }}
    >
      <div className="dialogBar">
        <h2 id={titleId}>{title}</h2>
        <button type="button" aria-label="关闭" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div className="dialogContent">{children}</div>
    </dialog>
  );
}

export function WorkDetails({ work, account }) {
  const fields = Object.entries(work.fields || {}).filter(
    ([k, v]) => k !== "title" && v !== "" && v != null,
  );
  return (
    <>
      <div className="detailIntro">
        {work.cover && (
          <Thumbnail className="detailCover" alt="作品封面" id={work.cover} />
        )}
        <div>
          <b>{work.fields.title || "未命名"}</b>
          <p>{account}</p>
          <small>
            {work.state} · {work.fields.schedule || work.date}
          </small>
        </div>
      </div>
      {work.metrics && (
        <div className="overview">
          {Object.entries(work.metrics).map(([k, v]) => (
            <article key={k}>
              <small>{k}</small>
              <b>{String(v ?? "—")}</b>
            </article>
          ))}
        </div>
      )}
      {fields.length > 0 && (
        <dl className="detailFields">
          {fields.map(([k, v]) => (
            <React.Fragment key={k}>
              <dt>
                {{
                  file: "成片",
                  schedule: "发布时间",
                  tags: "标签",
                  desc: "描述",
                  images: "图片",
                  note: "正文",
                  thumbnail: "封面",
                }[k] || k}
              </dt>
              <dd>{String(v)}</dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      <DialogAction title="原始记录">
        {() => <pre>{JSON.stringify(work, null, 2)}</pre>}
      </DialogAction>
    </>
  );
}
