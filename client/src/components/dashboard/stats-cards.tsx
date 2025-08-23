import { useQuery } from "@tanstack/react-query";
import { Server, Ban, RefreshCw, Clock } from "lucide-react";

interface DashboardStats {
  serverCount: number;
  activeBans: number;
  totalSyncs: number;
  recentActivity: any[];
}

export default function StatsCards() {
  const { data: stats, isLoading } = useQuery<DashboardStats>({
    queryKey: ['/api/dashboard/stats'],
  });

  const cards = [
    {
      title: "Connected Servers",
      value: stats?.serverCount ?? 0,
      change: "+2",
      changeLabel: "this week",
      icon: Server,
      color: "discord-blue",
    },
    {
      title: "Active Bans",
      value: stats?.activeBans ?? 0,
      change: "+12",
      changeLabel: "today",
      icon: Ban,
      color: "status-error",
    },
    {
      title: "Sync Actions",
      value: stats?.totalSyncs ?? 0,
      change: "+89",
      changeLabel: "today",
      icon: RefreshCw,
      color: "status-online",
    },
    {
      title: "Response Time",
      value: "142ms",
      change: "Fast",
      changeLabel: "performance",
      icon: Clock,
      color: "status-online",
    },
  ];

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="bg-discord-card p-6 rounded-xl animate-pulse">
            <div className="h-4 bg-discord-dark rounded w-3/4 mb-2"></div>
            <div className="h-8 bg-discord-dark rounded w-1/2 mb-4"></div>
            <div className="h-3 bg-discord-dark rounded w-1/3"></div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      {cards.map((card, index) => {
        const Icon = card.icon;
        return (
          <div key={card.title} className="bg-discord-card p-6 rounded-xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-discord-text-muted text-sm" data-testid={`text-stat-${index}-title`}>
                  {card.title}
                </p>
                <p className="text-2xl font-bold text-discord-text-bright" data-testid={`text-stat-${index}-value`}>
                  {card.value}
                </p>
              </div>
              <div className={`bg-${card.color} bg-opacity-20 p-3 rounded-lg`}>
                <Icon className={`text-${card.color} text-xl`} />
              </div>
            </div>
            <div className="mt-4 flex items-center">
              <span className="text-status-online text-sm">↗ {card.change}</span>
              <span className="text-discord-text-muted text-sm ml-2">{card.changeLabel}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
