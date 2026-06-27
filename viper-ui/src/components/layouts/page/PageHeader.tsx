// "use client";

import React from "react";
import type { LucideIcon } from "lucide-react";

interface PageHeaderProps {
  title: string;
  description?: string;
  icon: LucideIcon;
  iconColorClass?: string;
  iconBgClass?: string;
}

const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  icon: Icon,
  iconColorClass = "text-indigo-600",
  iconBgClass = "bg-white",
}) => {
  return (
    <div className="flex items-center gap-3">
      <div className={``}>
        {/* <Icon className={iconColorClass} size={18} /> */}
      </div>

      <div>
        <h4 className="text-xl font-medium text-slate-700">{title}</h4>
        {description && (
          <p className="text-sm text-slate-500">{description}</p>
        )}
      </div>
    </div>
  );
};

export default PageHeader;
