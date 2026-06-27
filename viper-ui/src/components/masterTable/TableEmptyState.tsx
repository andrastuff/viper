// components/masterTable/TableEmptyState.tsx
import React from "react";
import { SearchAlert, Inbox } from "lucide-react";

interface TableEmptyStateProps {
  colSpan: number;
  title?: string;
  description?: string;
  icon?: "search" | "empty";
  customIcon?: React.ReactNode;
}

export default function TableEmptyState({
  colSpan,
  title = "No data found",
  description = "There are no records to display at the moment.",
  icon = "empty",
  customIcon,
}: TableEmptyStateProps) {
  const dots = [
    { color: "bg-blue-500", delay: "0s" },
    { color: "bg-purple-500", delay: "0.2s" },
    { color: "bg-pink-500", delay: "0.4s" },
    { color: "bg-emerald-500", delay: "0.6s" },
    { color: "bg-amber-500", delay: "0.8s" },
  ];
  return (
    <tr>
      <td colSpan={colSpan} className="py-16 text-center">
        <div className="flex flex-col items-center justify-center space-y-4">
          {/* Icon */}
          <div className="relative">
            {customIcon ? (
              customIcon
            ) : (
              <div className="h-20 w-20 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 flex items-center justify-center mt-10">
                {icon === "search" ? (
                  <SearchAlert className="h-10 w-10 text-gray-400" />
                ) : (
                  <Inbox className="h-10 w-10 text-gray-400" />
                )}
              </div>
            )}
            
            {/* Decorative rings */}
            <div className="absolute inset-0 rounded-full border-2 border-gray-100 animate-ping opacity-20"></div>
            <div className="absolute inset-0 rounded-full border-2 border-gray-200 animate-ping opacity-10 delay-300"></div>
          </div>
          
          {/* Text */}
          <div className="max-w-md space-y-2">
            <h3 className="text-lg font-semibold text-gray-800">{title}</h3>
            <p className="text-sm text-gray-500">{description}</p>
          </div>
          
          {/* Decorative dots */}
          <div className="flex items-center space-x-3 pt-2">
            {dots.map((dot, index) => (
              <div
                key={index}
                className={`h-2.5 w-2.5 rounded-full shadow-sm ${dot.color}`}
                style={{
                  animation: `bounce 2s infinite ease-in-out ${dot.delay}`,
                }}
              ></div>
            ))}
          </div>
        </div>
        
        {/* CSS Animation untuk dots */}
        <style jsx>{`
          @keyframes bounce {
            0%, 100% {
              transform: translateY(0);
            }
            50% {
              transform: translateY(-5px);
            }
          }
        `}</style>
      </td>
    </tr>
  );
}