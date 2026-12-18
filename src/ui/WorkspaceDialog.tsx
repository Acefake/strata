import { X } from "lucide-react";
import { Button } from "./Controls";
import { HtmlRegion } from "./HtmlRegion";
import { t } from "../i18n";

type Props = { html: string; onClose: () => void; blocked: boolean };

// Keep form ids, validation and native commands intact while migrating dialog bodies.
export function WorkspaceDialog({ html, onClose, blocked }: Props) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const overlay = template.content.querySelector<HTMLElement>(".inline-modal");
  const card = overlay?.querySelector<HTMLElement>(".modal-card");
  const cancel = card?.querySelector<HTMLButtonElement>("#modal-cancel-btn");
  if (!overlay || !card || !cancel || overlay.classList.contains("direct-fullscreen-overlay")) {
    return <HtmlRegion content={html}/>;
  }

  const heading = card.querySelector<HTMLElement>(":scope > .modal-title, :scope > .ext-form-head > .modal-title, .settings-nav-title, .cue-modal-title");
  const title = heading?.textContent?.trim() || overlay.getAttribute("aria-label") || t("叠境");
  const logo = heading?.querySelector<HTMLImageElement>(":scope > img.account-add-logo")?.getAttribute("src");
  heading?.remove();
  const text = cancel.textContent?.trim();
  if (text === t("关闭") || text === t("关闭 (Esc)") || text === "✕") {
    const footer = cancel.parentElement;
    cancel.remove();
    if (footer?.matches(".modal-footer,.cue-modal-top") && !footer.childElementCount) footer.remove();
  }
  return <div className={overlay.className} role="dialog" aria-modal="true" aria-labelledby="workspace-dialog-title">
    <section className="workspace-dialog flex min-h-0 flex-col">
      <header className="dialog-caption flex shrink-0 items-center justify-between gap-[12px]">
        <h2 id="workspace-dialog-title" className="truncate">
          {logo && <img className="account-add-logo" src={logo} alt="" draggable={false}/>}
          {title}
        </h2>
        <Button icon={X} className="dialog-close inline-flex items-center justify-center"
          label={t("关闭")} disabled={blocked || cancel.disabled} onClick={onClose}/>
      </header>
      <HtmlRegion content={overlay}/>
    </section>
  </div>;
}
