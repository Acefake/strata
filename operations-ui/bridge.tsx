import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export const box = (op: string, data?: unknown) =>
  invoke<any>("operations_call", { op, data: data ?? null }).catch((reason) => {
    throw new Error(String(reason));
  });

export function Thumbnail({ id, frame = false, ...attrs }) {
  const [src, setSrc] = useState("");
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    let active = true;
    setSrc("");
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      box("thumbnail", { id, frame })
        .then((value) => {
          if (active && value) setSrc(value);
        })
        .catch(() => {});
    });
    observer.observe(ref.current!);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [id, frame]);
  return <img ref={ref} {...attrs} src={src || undefined} />;
}
