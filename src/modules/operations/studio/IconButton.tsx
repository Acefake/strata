import type { ButtonHTMLAttributes } from "react";
import type { LucideIcon } from "lucide-react";

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
};

export function IconButton({
  icon: Icon,
  label,
  className = "",
  ...props
}: IconButtonProps) {
  return (
    <button
      type="button"
      className={`iconButton ${className}`}
      aria-label={label}
      {...props}
    >
      <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
      <span aria-hidden="true" className="iconHint">
        {label}
      </span>
    </button>
  );
}
