'use client';

import { useState, useRef, useEffect } from 'react';
import {
  Brain,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { chatMenu, dashboardMenu, channelItems } from './menus';
import { cn } from '@/lib/utils';

interface NavItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href: string;
}

interface SidebarProps {
  onClearChat?: () => void;
}

export function Sidebar({ onClearChat }: SidebarProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pathname = usePathname();

  const toggleSidebar = () => {
    setIsCollapsed(!isCollapsed);
  };

  const handleMouseEnter = () => {
    if (isCollapsed) {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
        hoverTimeoutRef.current = null;
      }
      setIsHovered(true);
    }
  };

  const handleMouseLeave = () => {
    if (isCollapsed && isHovered) {
      hoverTimeoutRef.current = setTimeout(() => {
        setIsHovered(false);
      }, 150);
    }
  };

  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
      }
    };
  }, []);

  const showExpanded = !isCollapsed || isHovered;
  const isDashboard = pathname.startsWith('/dashboard');

  const renderNavItems = (items: NavItem[]) => {
    return items.map((item) => {
      const isActive = pathname === item.href;
      
      return (
        <Link
          href={item.href}
          key={item.label}
          className={cn(
            'flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm transition-all duration-300',
            !showExpanded && 'justify-center px-0',
            isActive
              ? 'bg-white/10 text-white'
              : 'text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
          )}
          title={!showExpanded ? item.label : undefined}
        >
          <item.icon className="h-4 w-4 shrink-0" />
          {showExpanded && <span className="truncate whitespace-nowrap transition-all duration-300 opacity-100">{item.label}</span>}
        </Link>
      );
    });
  };

  return (
    <aside
      ref={sidebarRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={cn(
        'hidden shrink-0 border-r border-zinc-200/80 bg-[#101214] text-zinc-100 transition-all duration-300 ease-in-out lg:flex lg:flex-col relative',
        showExpanded ? 'w-[284px]' : 'w-[68px]'
      )}
    >
      <div className="flex h-16 items-center gap-3 border-b border-white/10 px-4">
        {showExpanded && (
          <>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-zinc-950 transition-all duration-300 opacity-100">
              <Brain className="h-5 w-5" />
            </div>
            <div className="min-w-0 transition-all duration-300 opacity-100">
              <div className="truncate text-sm font-semibold">VIPER</div>
              <div className="truncate text-xs text-zinc-400">Cognitive AI Engine</div>
            </div>
          </>
        )}
       
        <Button
          size="icon"
          variant="ghost"
          onClick={toggleSidebar}
          className={cn(
            'h-8 w-8 text-zinc-400 hover:bg-white/10 hover:text-white transition-all duration-300 shrink-0',
            showExpanded ? 'ml-auto' : 'ml-auto mr-auto mt-2'
          )}
        >
          {isCollapsed && !isHovered ? (
            <PanelRight className="h-4 w-4" />
          ) : (
            <PanelLeft className="h-4 w-4" />
          )}
        </Button>
      </div>

      {!isDashboard && (
        <div
          className={cn(
            'space-y-4 px-3 py-4 transition-all duration-300',
            !showExpanded && 'px-2'
          )}
        >
          {showExpanded ? (
            <Button
              onClick={onClearChat}
              className="h-10 w-full justify-start rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 transition-all duration-300"
            >
              <Plus className="h-4 w-4" />
              <span className="transition-all duration-300 opacity-100 whitespace-nowrap">New chat</span>
            </Button>
          ) : (
            <Button
              onClick={onClearChat}
              size="icon"
              className="h-10 w-10 mx-auto flex items-center justify-center rounded-lg bg-white text-zinc-950 hover:bg-zinc-200 transition-all duration-300"
            >
              <Plus className="h-4 w-4" />
            </Button>
          )}

          {showExpanded ? (
            <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-zinc-400 transition-all duration-300 opacity-100">
              <Search className="h-4 w-4 shrink-0" />
              <span className="whitespace-nowrap">Search conversations</span>
            </div>
          ) : (
            <div className="flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] p-2 text-zinc-400 transition-all duration-300 opacity-100">
              <Search className="h-4 w-4" />
            </div>
          )}
        </div>
      )}

      {/* Dynamic Navigation */}
      {isDashboard ? (
        // Dashboard Navigation with Groups - for /dashboard/*
        <nav className="flex-1 overflow-y-auto px-3 pt-4 space-y-6">
          {dashboardMenu.map((group) => (
            <div key={group.groupLabel}>
              {showExpanded && (
                <div className="mb-2 px-2 mt-4 text-[11px] font-medium uppercase tracking-wide text-zinc-500 transition-all duration-300 opacity-100">
                  {group.groupLabel}
                </div>
              )}
              <div className={cn('space-y-1', !showExpanded && 'flex flex-col items-center')}>
                {renderNavItems(group.items)}
              </div>
            </div>
          ))}
        </nav>
      ) : (
        // Chat Navigation - for /
        <>
          <nav className={cn('px-3 transition-all duration-300', !showExpanded && 'px-2')}>
            {showExpanded && (
              <div className="mb-2 px-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500 transition-all duration-300 opacity-100">
                Workspace
              </div>
            )}
            <div className="space-y-1">
              {renderNavItems(chatMenu)}
            </div>
          </nav>

          <div className={cn('mt-5 px-3 transition-all duration-300', !showExpanded && 'px-2')}>
            {showExpanded && (
              <div className="mb-2 px-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500 transition-all duration-300 opacity-100">
                Channels
              </div>
            )}
            <div className="space-y-2">
              {channelItems.map((item) => (
                <div
                  key={item.label}
                  className={cn(
                    'rounded-lg border border-white/10 bg-white/[0.04] transition-all duration-300',
                    showExpanded ? 'px-3 py-2' : 'p-2 flex justify-center'
                  )}
                  title={!showExpanded ? `${item.label} - ${item.status}` : undefined}
                >
                  {showExpanded ? (
                    <div className="flex items-center justify-between gap-2 transition-all duration-300 opacity-100">
                      <span className="text-sm text-zinc-200 whitespace-nowrap">{item.label}</span>
                      <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-400 whitespace-nowrap">
                        {item.status}
                      </span>
                    </div>
                  ) : (
                    <span className="text-[10px] text-zinc-400">{item.label.charAt(0)}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <div className="mt-auto border-t border-white/10 p-3 transition-all duration-300">
        {showExpanded ? (
          <div className="rounded-xl bg-white/[0.06] p-3 transition-all duration-300 opacity-100">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Sparkles className="h-4 w-4 text-emerald-400 shrink-0" />
              <span className="whitespace-nowrap">Human-like mode</span>
            </div>
            <p className="mt-2 text-xs leading-5 text-zinc-400">
              Context, memory, automation, and recovery are active through the VIPER pipeline.
            </p>
          </div>
        ) : (
          <div className="flex justify-center rounded-xl bg-white/[0.06] p-3 transition-all duration-300 opacity-100">
            <Sparkles className="h-4 w-4 text-emerald-400" />
          </div>
        )}
      </div>
    </aside>
  );
}