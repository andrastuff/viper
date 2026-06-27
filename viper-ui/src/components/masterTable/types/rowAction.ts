import { LucideIcon } from "lucide-react";

export type RowAction<T> =
  | {
      type: "link";
      label: string;
      icon?: LucideIcon;
      href: string;
      disabled?: boolean;
      external?: boolean;
      hidden?: (row: T) => boolean;
    }
  | {
      type: "action";
      label: string;
      icon?: LucideIcon;
      onClick: (row: T) => void;
      disabled?: boolean | ((row: T) => boolean);
      hidden?: (row: T) => boolean;
      variant?: "default" | "destructive" | any;
    }
  | {
      type: "separator";
    };
