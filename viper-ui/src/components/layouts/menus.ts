import {
  LayoutDashboard,
  MessageSquareText,
  Cable,
  Bot,
  Puzzle,
  Settings,
} from 'lucide-react';

export interface NavItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
}

export interface NavGroup {
  groupLabel: string;
  items: NavItem[];
}

export interface ChannelItem {
  label: string;
  status: string;
}

export const chatMenu: NavItem[] = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
  { label: 'Chat', icon: MessageSquareText, href: '/' },
  { label: 'Channel Integration', icon: Cable, href: '/channels' },
];

export const dashboardMenu: NavGroup[] = [
  {
    groupLabel: 'Workspace',
    items: [
      { label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
      { label: 'Chat', icon: MessageSquareText, href: '/' },
      { label: 'Agent', icon: Bot, href: '/dashboard/agent' },
      { label: 'Capability', icon: Puzzle, href: '/dashboard/capabilities' },
    ],
  },
  {
    groupLabel: 'Preference',
    items: [
      { label: 'Channel Integration', icon: Cable, href: '/channels' },
      { label: 'Settings', icon: Settings, href: '/settings' },
    ],
  },
];

export const channelItems: ChannelItem[] = [
  { label: 'WhatsApp', status: 'Planned' },
  { label: 'Email', status: 'Planned' },
  { label: 'Telegram', status: 'Planned' },
];