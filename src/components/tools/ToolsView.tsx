import { type TabGroup } from '@/lib/storage';
import { LinkHealthTool } from './LinkHealthTool';
import { DuplicateCleanerTool } from './DuplicateCleanerTool';
import { DomainOrganizerTool } from './DomainOrganizerTool';
import { StaleTabsTool } from './StaleTabsTool';
import {
  Activity,
  Copy,
  FolderTree,
  Clock,
  Sparkles,
} from 'lucide-react';

interface ToolsViewProps {
  tabGroups: TabGroup[];
  onDataMutated?: () => void;
  /** The tool on screen. The owner keeps it, so a link can open a certain tool and Tools reopens on the last one. */
  activeTool: SubToolId;
  onToolChange: (tool: SubToolId) => void;
}

export type SubToolId = 'link-health' | 'duplicates' | 'domain-organizer' | 'stale-tabs';

export function ToolsView({ tabGroups, onDataMutated, activeTool, onToolChange }: ToolsViewProps) {
  const subTools = [
    {
      id: 'link-health' as const,
      label: 'Link Health',
      icon: Activity,
      description: 'Find broken and redirected links, and update or remove them',
    },
    {
      id: 'duplicates' as const,
      label: 'Duplicates',
      icon: Copy,
      description: 'Find and remove tabs you saved more than once',
    },
    {
      id: 'domain-organizer' as const,
      label: 'Domain Sorter',
      icon: FolderTree,
      description: 'See your tabs by website, and gather each site into one collection',
    },
    {
      id: 'stale-tabs' as const,
      label: 'Stale Tabs',
      icon: Clock,
      description: 'Find collections you saved a long time ago, and archive or delete them',
    },
  ];

  return (
    <div className="flex flex-col h-full space-y-4">
      {/* Sub-Navigation Segmented Pill Bar */}
      <div className="shrink-0 flex items-center justify-between gap-3 border-b border-border/70 pb-3">
        <div
          role="tablist"
          aria-label="Tools"
          className="flex items-center gap-1.5 p-1 bg-muted/40 rounded-xl border border-border/60 overflow-x-auto max-w-full custom-scrollbar"
        >
          {subTools.map((tool) => {
            const Icon = tool.icon;
            const isSelected = activeTool === tool.id;

            return (
              <button
                key={tool.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onToolChange(tool.id)}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all shrink-0 ${
                  isSelected
                    ? 'bg-card text-foreground shadow-sm ring-1 ring-border/80'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50 cursor-pointer'
                }`}
                title={tool.description}
              >
                <Icon className={`w-3.5 h-3.5 ${isSelected ? 'text-primary' : 'text-muted-foreground'}`} />
                <span>{tool.label}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden sm:flex items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="w-3.5 h-3.5 text-primary" />
          <span className="font-medium">Power Tools Hub</span>
        </div>
      </div>

      {/* Active Sub-Tool Canvas */}
      <div className="flex-1 min-h-0">
        {activeTool === 'link-health' && (
          <LinkHealthTool tabGroups={tabGroups} onDataMutated={onDataMutated} />
        )}
        {activeTool === 'duplicates' && (
          <DuplicateCleanerTool tabGroups={tabGroups} onDataMutated={onDataMutated} />
        )}
        {activeTool === 'domain-organizer' && (
          <DomainOrganizerTool tabGroups={tabGroups} onDataMutated={onDataMutated} />
        )}
        {activeTool === 'stale-tabs' && (
          <StaleTabsTool tabGroups={tabGroups} onDataMutated={onDataMutated} />
        )}
      </div>
    </div>
  );
}
