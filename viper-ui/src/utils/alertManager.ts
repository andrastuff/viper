// utils/alertManager.ts
import { AlertItem } from "@/components/alert/AlertContainer";

type AlertType = AlertItem["type"];

interface AlertSubscriber {
  id: string;
  callback: (alerts: AlertItem[]) => void;
}

class AlertManager {
  private alerts: AlertItem[] = [];
  private subscribers: AlertSubscriber[] = [];
  private nextId = 0;

  subscribe(callback: (alerts: AlertItem[]) => void): string {
    const id = `subscriber-${this.nextId++}`;
    this.subscribers.push({ id, callback });
    // Immediately notify with current alerts
    callback(this.alerts);
    return id;
  }

  unsubscribe(id: string): void {
    this.subscribers = this.subscribers.filter((sub) => sub.id !== id);
  }

  private notify(): void {
    this.subscribers.forEach((sub) => sub.callback([...this.alerts]));
  }

  addAlert(
    type: AlertType,
    title: string,
    message: string,
    options?: {
      duration?: number;
      autoClose?: boolean;
    }
  ): string {
    const existing = this.alerts.find(
      (alert) =>
        alert.type === type &&
        alert.title === title &&
        alert.message === message
    );
    if (existing) {
      return existing.id;
    }
    const id = `alert-${Date.now()}-${Math.random()}`;
    const newAlert: AlertItem = {
      id,
      type,
      title,
      message,
      autoClose: options?.autoClose ?? true,
      duration: options?.duration ?? 5000,
    };

    this.alerts.push(newAlert);
    this.notify();
    return id;
  }

  removeAlert(id: string): void {
    this.alerts = this.alerts.filter((alert) => alert.id !== id);
    this.notify();
  }

  clearAllAlerts(): void {
    this.alerts = [];
    this.notify();
  }

  getAlerts(): AlertItem[] {
    return [...this.alerts];
  }
}

// Singleton instance
export const alertManager = new AlertManager();

