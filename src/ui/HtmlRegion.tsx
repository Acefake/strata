import { useLayoutEffect, useRef } from "react";

// Keys are local to a parent. Two conversations can have the same message id.
function key(node: Node): string | undefined {
  if (!(node instanceof Element)) return;
  if (node.id) return "#" + node.id;
  for (const attr of ["data-msg-id", "data-chat-scroll-key", "data-cmd-action"]) {
    const value = node.getAttribute(attr);
    if (value) return attr + ":" + value + ":" + (node.getAttribute("data-cmd-payload") ?? "");
  }
  if (node.matches(".group-composer, .group-input-row, .modal-card, .modal-footer")) return "." + node.classList[0];
}

function patchElement(current: Element, next: Element) {
  // Read form defaults before changing attributes. An edit can be ahead of a snapshot.
  const updateValue = current instanceof HTMLInputElement && next instanceof HTMLInputElement
    && current.type !== "file" && (current.defaultValue !== next.defaultValue || current !== document.activeElement);
  const updateText = current instanceof HTMLTextAreaElement && next instanceof HTMLTextAreaElement
    && (current.defaultValue !== next.defaultValue || current !== document.activeElement);
  for (const attr of Array.from(current.attributes)) {
    if (!next.hasAttribute(attr.name) && attr.name !== "data-prog-scroll-expected" &&
        attr.name !== "data-user-scrolled" && attr.name !== "data-user-interacted") {
      current.removeAttributeNode(attr);
    }
  }
  for (const attr of Array.from(next.attributes)) {
    if (current.getAttribute(attr.name) === attr.value) continue;
    if (attr.namespaceURI) current.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    else current.setAttribute(attr.name, attr.value);
  }
  if (current instanceof HTMLInputElement && next instanceof HTMLInputElement) {
    if (updateValue && current.value !== next.value) current.value = next.value;
    if (current.checked !== next.checked) current.checked = next.checked;
    return;
  }
  if (current instanceof HTMLTextAreaElement && next instanceof HTMLTextAreaElement) {
    if (updateText) {
      current.defaultValue = next.defaultValue;
      if (current.value !== next.value) current.value = next.value;
    }
    return;
  }
  const selected = next instanceof HTMLSelectElement && !next.multiple ? next.selectedIndex : undefined;
  patchChildren(current, next);
  if (current instanceof HTMLSelectElement && selected !== undefined && current.selectedIndex !== selected) {
    current.selectedIndex = selected;
  }
}

export function patchChildren(parent: Element, next: ParentNode) {
  if (!parent.hasChildNodes()) {
    parent.append(...Array.from(next.childNodes));
    return;
  }
  const keyed = new Map<string, Node>();
  for (const child of parent.childNodes) {
    const id = key(child);
    if (id) keyed.set(id, child);
  }
  let cursor = parent.firstChild;
  for (const child of Array.from(next.childNodes)) {
    const id = key(child);
    const old = id ? keyed.get(id) : cursor && !key(cursor) ? cursor : null;
    if (id) keyed.delete(id);
    if (!old || old.nodeName !== child.nodeName || (old instanceof Element && child instanceof Element &&
        (old.namespaceURI !== child.namespaceURI || old.getAttribute("type") !== child.getAttribute("type")))) {
      parent.insertBefore(child, cursor);
      continue;
    }
    if (old !== cursor) {
      // Removing obsolete siblings avoids detaching a focused control on a filter change.
      while (cursor && cursor !== old && !key(cursor)) {
        const obsolete = cursor;
        cursor = cursor.nextSibling;
        parent.removeChild(obsolete);
      }
      if (old !== cursor) parent.insertBefore(old, cursor);
    }
    if (old instanceof Element && child instanceof Element) {
      // isEqualNode compares attributes, not the live state of a checkbox or select.
      if (!old.isEqualNode(child) || old.matches("select,input,textarea") || old.querySelector("select,input,textarea")) {
        patchElement(old, child);
      }
    } else if (old.nodeValue !== child.nodeValue) old.nodeValue = child.nodeValue;
    cursor = old.nextSibling;
  }
  while (cursor) {
    const rest = cursor.nextSibling;
    parent.removeChild(cursor);
    cursor = rest;
  }
}

export function patchHtml(parent: Element, html: string) {
  if (!parent.hasChildNodes()) {
    parent.innerHTML = html;
    return;
  }
  const template = document.createElement("template");
  template.innerHTML = html;
  patchChildren(parent, template.content);
}

export function HtmlRegion({ content }: { content: string | Element }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!root.current) return;
    if (typeof content === "string") patchHtml(root.current, content);
    else patchChildren(root.current, content);
    // Sending a draft can reset the model to the same empty default as the last render.
    const input = root.current.querySelector<HTMLTextAreaElement>("#group-chat-input, #cue-direct-input");
    if (input && input.value !== input.defaultValue) input.value = input.defaultValue;
  });
  return <div className="contents" ref={root}/>;
}
