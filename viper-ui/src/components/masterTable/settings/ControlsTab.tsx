// components/masterTable/settings/ControlsTab.tsx
import React from 'react';
import { ToggleSwitch } from "../ui/ToggleSwitch";

interface ControlsTabProps {
  settings: {
    showCheckbox: boolean;
    showAutoNumber: boolean;
    showActions: boolean;
  };
  onToggleCheckbox: (enabled: boolean) => void;
  onToggleAutoNumber: (enabled: boolean) => void;
  onToggleActions: (enabled: boolean) => void;
}

export const ControlsTab: React.FC<ControlsTabProps> = ({
  settings,
  onToggleCheckbox,
  onToggleAutoNumber,
  onToggleActions
}) => {
  return (
    <div className="space-y-3 sm:space-y-4">
      <div>
        <h4 className="text-[9px] sm:text-xs font-medium text-gray-500 mb-1.5 sm:mb-3 uppercase tracking-wider">
          Table Display Options (3)
        </h4>
        <div className="space-y-1.5 sm:space-y-3">
          <div className="flex items-center justify-between py-1 sm:py-2 border-b border-gray-100">
            <span className="text-[10px] sm:text-[11px] text-gray-700">Show Checkbox</span>
            <ToggleSwitch
              enabled={settings.showCheckbox}
              onChange={() => onToggleCheckbox(!settings.showCheckbox)}
              size="sm"
            />
          </div>
          <div className="flex items-center justify-between py-1 sm:py-2 border-b border-gray-100">
            <span className="text-[10px] sm:text-[11px] text-gray-700">Show Auto Number</span>
            <ToggleSwitch
              enabled={settings.showAutoNumber}
              onChange={() => onToggleAutoNumber(!settings.showAutoNumber)}
              size="sm"
            />
          </div>
          <div className="flex items-center justify-between py-1 sm:py-2">
            <span className="text-[10px] sm:text-[11px] text-gray-700">Show Action Bar</span>
            <ToggleSwitch
              enabled={settings.showActions}
              onChange={() => onToggleActions(!settings.showActions)}
              size="sm"
            />
          </div>
        </div>
      </div>

      {/* Info Box */}
      <div className="mt-2 sm:mt-4 p-1.5 sm:p-3 bg-blue-50 rounded-lg border border-blue-100">
        <p className="text-[9px] sm:text-xs text-blue-700 leading-relaxed">
          <span className="font-medium">💡 Note:</span> Settings for built-in table elements
        </p>
      </div>
    </div>
  );
};