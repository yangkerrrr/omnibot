import { Ban, UserCheck, List, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQuery } from "@tanstack/react-query";

interface QuickActionsProps {
  onOpenBanModal: () => void;
}

export default function QuickActions({ onOpenBanModal }: QuickActionsProps) {
  const { data: recentActivity } = useQuery({
    queryKey: ['/api/audit-logs'],
    select: (data) => Array.isArray(data) ? data.slice(0, 3) : [],
  });

  return (
    <div className="space-y-6">
      {/* Moderation Panel */}
      <div className="bg-discord-card rounded-xl p-6">
        <h3 className="text-lg font-bold text-discord-text-bright mb-4" data-testid="text-moderation-title">
          Quick Moderation
        </h3>
        <div className="space-y-3">
          <Button
            variant="ghost"
            className="w-full flex items-center justify-between p-3 bg-discord-dark hover:bg-opacity-80 text-left"
            onClick={onOpenBanModal}
            data-testid="button-global-ban"
          >
            <div className="flex items-center space-x-3">
              <Ban className="w-4 h-4 text-status-error" />
              <span className="font-medium">Global Ban User</span>
            </div>
            <ChevronRight className="w-4 h-4 text-discord-text-muted" />
          </Button>

          <Button
            variant="ghost"
            className="w-full flex items-center justify-between p-3 bg-discord-dark hover:bg-opacity-80 text-left"
            data-testid="button-global-unban"
          >
            <div className="flex items-center space-x-3">
              <UserCheck className="w-4 h-4 text-status-online" />
              <span className="font-medium">Global Unban User</span>
            </div>
            <ChevronRight className="w-4 h-4 text-discord-text-muted" />
          </Button>

          <Button
            variant="ghost"
            className="w-full flex items-center justify-between p-3 bg-discord-dark hover:bg-opacity-80 text-left"
            data-testid="button-view-all-bans"
          >
            <div className="flex items-center space-x-3">
              <List className="w-4 h-4 text-discord-blue" />
              <span className="font-medium">View All Bans</span>
            </div>
            <ChevronRight className="w-4 h-4 text-discord-text-muted" />
          </Button>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="bg-discord-card rounded-xl p-6">
        <h3 className="text-lg font-bold text-discord-text-bright mb-4" data-testid="text-activity-title">
          Recent Activity
        </h3>
        <div className="space-y-3">
          {recentActivity && recentActivity.length > 0 ? (
            recentActivity.map((activity: any, index: number) => (
              <div key={activity.id} className="flex items-start space-x-3" data-testid={`activity-item-${index}`}>
                <div className={`w-2 h-2 rounded-full mt-2 ${
                  activity.action === 'ban' ? 'bg-status-error' :
                  activity.action === 'unban' ? 'bg-status-online' :
                  'bg-discord-blue'
                }`}></div>
                <div className="flex-1">
                  <p className="text-sm font-medium text-discord-text">
                    {activity.action === 'ban' && `User banned across ${activity.serverCount} servers`}
                    {activity.action === 'unban' && `User unbanned across ${activity.serverCount} servers`}
                    {activity.action === 'sync' && 'Auto-sync completed'}
                  </p>
                  <p className="text-xs text-discord-text-muted">
                    {activity.targetUsername && `${activity.targetUsername} • `}
                    {new Date(activity.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
            ))
          ) : (
            <div className="text-center py-4">
              <p className="text-sm text-discord-text-muted">No recent activity</p>
            </div>
          )}
        </div>
        <Button
          variant="ghost"
          className="w-full mt-4 text-sm text-discord-blue hover:text-discord-blue-hover"
          data-testid="button-view-full-log"
        >
          View Full Activity Log →
        </Button>
      </div>
    </div>
  );
}
