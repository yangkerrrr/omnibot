import { Globe, LayoutDashboard, Server, Gavel, FileText, Settings, Activity, Clock } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";

interface SidebarProps {
  onOpenBanModal: () => void;
}

interface DashboardStats {
  serverCount: number;
  activeBans: number;
  totalSyncs: number;
  recentActivity: any[];
}

export default function Sidebar({ onOpenBanModal }: SidebarProps) {
  const { data: stats } = useQuery<DashboardStats>({
    queryKey: ['/api/dashboard/stats'],
  });

  const navItems = [
    { icon: LayoutDashboard, label: "Overview", active: true },
    { icon: Server, label: "Servers", count: stats?.serverCount ?? 0 },
    { icon: Gavel, label: "Moderation" },
    { icon: FileText, label: "Audit Logs" },
    { icon: Settings, label: "Settings" },
  ];

  return (
    <aside className="w-64 bg-discord-darker border-r border-discord-card flex-shrink-0">
      <div className="p-6">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 bg-discord-blue rounded-full flex items-center justify-center">
            <Globe className="w-4 h-4 text-discord-darker" />
          </div>
          <h1 className="text-xl font-bold text-discord-text-bright" data-testid="text-sidebar-title">
            OmniBan
          </h1>
        </div>
        <p className="text-sm text-discord-text-muted mt-1">Bot Dashboard</p>
      </div>

      <nav className="px-4 pb-4">
        <ul className="space-y-2">
          {navItems.map((item, index) => {
            const Icon = item.icon;
            return (
              <li key={item.label}>
                <button
                  className={cn(
                    "flex items-center space-x-3 px-3 py-2 rounded-lg w-full text-left transition-colors",
                    item.active
                      ? "bg-discord-blue text-discord-darker font-semibold"
                      : "text-discord-text hover:bg-discord-card"
                  )}
                  data-testid={`button-nav-${item.label.toLowerCase().replace(' ', '-')}`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                  {item.count !== undefined && (
                    <span className="ml-auto text-xs bg-discord-card px-2 py-1 rounded-full">
                      {item.count}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {/* Bot Status */}
        <div className="mt-8 p-4 bg-discord-card rounded-lg">
          <div className="flex items-center space-x-3">
            <div className="w-3 h-3 bg-status-online rounded-full animate-pulse"></div>
            <div>
              <p className="text-sm font-semibold text-discord-text" data-testid="text-bot-status">
                Bot Status
              </p>
              <p className="text-xs text-discord-text-muted">Online & Syncing</p>
            </div>
          </div>
          <div className="mt-3">
            <div className="flex justify-between text-xs text-discord-text-muted">
              <span>Uptime</span>
              <span data-testid="text-bot-uptime">72h 14m</span>
            </div>
            <div className="flex justify-between text-xs text-discord-text-muted mt-1">
              <span>Sync Actions</span>
              <span data-testid="text-sync-count">{stats?.totalSyncs ?? 0}</span>
            </div>
          </div>
        </div>
      </nav>
    </aside>
  );
}
