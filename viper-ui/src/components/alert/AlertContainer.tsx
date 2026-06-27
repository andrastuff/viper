// components/Alert/AlertContainer.tsx
"use client";

import React, { useEffect, useState, useRef } from "react";
import Alert, { AlertType } from "./Alert";

export interface AlertItem {
  id: string;
  type: AlertType;
  title: string;
  message: string;
  autoClose?: boolean;
  duration?: number;
}

interface AlertContainerProps {
  alerts: AlertItem[];
  onCloseAlert: (id: string) => void;
  maxAlerts?: number;
  position?: "top" | "bottom";
}

const AlertContainer: React.FC<AlertContainerProps> = ({
  alerts,
  onCloseAlert,
  maxAlerts = 3,
  position = "top",
}) => {
  const displayedAlerts = alerts.slice(0, maxAlerts);
  const [visibleAlerts, setVisibleAlerts] = useState<AlertItem[]>([]);
  const [animatingAlerts, setAnimatingAlerts] = useState<Set<string>>(new Set());
  const prevAlertsRef = useRef<AlertItem[]>([]);
  const isInitialMount = useRef(true);

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      setVisibleAlerts(displayedAlerts);
      displayedAlerts.forEach((alert) => {
        setAnimatingAlerts((prev) => new Set(prev).add(alert.id));
      });
      prevAlertsRef.current = displayedAlerts;
      return;
    }

    const prevIds = new Set(prevAlertsRef.current.map((a) => a.id));
    const currentIds = new Set(displayedAlerts.map((a) => a.id));

    // Add new alerts with entering animation
    displayedAlerts.forEach((alert) => {
      if (!prevIds.has(alert.id)) {
        setVisibleAlerts((prev) => [...prev, alert]);
        // Trigger animation after a small delay
        setTimeout(() => {
          setAnimatingAlerts((prev) => new Set(prev).add(alert.id));
        }, 10);
      }
    });

    // Remove alerts that are no longer in the list with exiting animation
    prevAlertsRef.current.forEach((alert) => {
      if (!currentIds.has(alert.id)) {
        setAnimatingAlerts((prev) => {
          const next = new Set(prev);
          next.delete(alert.id);
          return next;
        });
        setTimeout(() => {
          setVisibleAlerts((prev) => prev.filter((a) => a.id !== alert.id));
        }, 300);
      }
    });

    prevAlertsRef.current = displayedAlerts;
  }, [displayedAlerts]);

  if (visibleAlerts.length === 0) return null;

  return (
    <div className="fixed inset-0 z-500 pointer-events-none">
      <div className={`flex ${position === "top" ? "items-start justify-center pt-8" : "items-end justify-center pb-8"} min-h-full`}>
        <div className="w-full max-w-md mx-4 space-y-3 pointer-events-auto">
          {visibleAlerts.map((alert, index) => {
            const isAnimating = animatingAlerts.has(alert.id);
            const isNew = !prevAlertsRef.current.find((a) => a.id === alert.id);
            
            return (
              <div
                key={alert.id}
                className={`transition-all duration-300 ease-out ${
                  isAnimating
                    ? "opacity-100 translate-y-0 scale-100"
                    : "opacity-0 -translate-y-4 scale-95"
                }`}
                style={{
                  transitionDelay: isNew && isAnimating ? `${index * 50}ms` : "0ms",
                }}
              >
                <Alert
                  type={alert.type}
                  title={alert.title}
                  message={alert.message}
                  onClose={() => {
                    setAnimatingAlerts((prev) => {
                      const next = new Set(prev);
                      next.delete(alert.id);
                      return next;
                    });
                    setTimeout(() => {
                      onCloseAlert(alert.id);
                    }, 300);
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default AlertContainer;
