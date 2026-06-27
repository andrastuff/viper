// components/masterTable/settings/BaseTab.tsx
import React from 'react';

interface BaseTabProps {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}

export const BaseTab: React.FC<BaseTabProps> = ({ title, children, action }) => {
  return (
    <div className="space-y-4 sm:space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="text-[9px] sm:text-xs font-medium text-gray-500 uppercase tracking-wider">
          {title}
        </h4>
        {action && <div>{action}</div>}
      </div>
      {children}
    </div>
  );
};