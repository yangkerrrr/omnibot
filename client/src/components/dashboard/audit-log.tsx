import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Ban, UserCheck, RefreshCw } from "lucide-react";

export default function AuditLog() {
  const { data: auditLogs, isLoading } = useQuery({
    queryKey: ['/api/audit-logs'],
    select: (data) => Array.isArray(data) ? data.slice(0, 10) : [],
  });

  const getActionIcon = (action: string) => {
    switch (action) {
      case 'ban':
        return <Ban className="w-3 h-3 mr-1" />;
      case 'unban':
        return <UserCheck className="w-3 h-3 mr-1" />;
      case 'sync':
        return <RefreshCw className="w-3 h-3 mr-1" />;
      default:
        return null;
    }
  };

  const getActionBadge = (action: string) => {
    switch (action) {
      case 'ban':
        return (
          <Badge className="bg-status-error bg-opacity-20 text-status-error border-0">
            {getActionIcon(action)}
            Global Ban
          </Badge>
        );
      case 'unban':
        return (
          <Badge className="bg-status-online bg-opacity-20 text-status-online border-0">
            {getActionIcon(action)}
            Global Unban
          </Badge>
        );
      case 'sync':
        return (
          <Badge className="bg-discord-blue bg-opacity-20 text-discord-blue border-0">
            {getActionIcon(action)}
            Auto Sync
          </Badge>
        );
      default:
        return null;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return (
          <Badge className="bg-status-online bg-opacity-20 text-status-online border-0">
            <div className="w-1.5 h-1.5 bg-status-online rounded-full mr-1"></div>
            Completed
          </Badge>
        );
      case 'failed':
        return (
          <Badge className="bg-status-error bg-opacity-20 text-status-error border-0">
            <div className="w-1.5 h-1.5 bg-status-error rounded-full mr-1"></div>
            Failed
          </Badge>
        );
      case 'partial':
        return (
          <Badge className="bg-status-warning bg-opacity-20 text-status-warning border-0">
            <div className="w-1.5 h-1.5 bg-status-warning rounded-full mr-1"></div>
            Partial
          </Badge>
        );
      default:
        return null;
    }
  };

  if (isLoading) {
    return (
      <div className="bg-discord-card rounded-xl p-6">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-discord-text-bright">Recent Audit Log</h3>
        </div>
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="animate-pulse">
              <div className="h-4 bg-discord-dark rounded w-full mb-2"></div>
              <div className="h-3 bg-discord-dark rounded w-3/4"></div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-discord-card rounded-xl p-6">
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-xl font-bold text-discord-text-bright" data-testid="text-audit-log-title">
          Recent Audit Log
        </h3>
        <Button
          variant="ghost"
          className="text-discord-blue hover:text-discord-blue-hover font-medium"
          data-testid="button-view-full-audit"
        >
          View All →
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="text-left border-b border-discord-dark">
              <th className="pb-3 text-sm font-semibold text-discord-text-muted">Time</th>
              <th className="pb-3 text-sm font-semibold text-discord-text-muted">Action</th>
              <th className="pb-3 text-sm font-semibold text-discord-text-muted">User</th>
              <th className="pb-3 text-sm font-semibold text-discord-text-muted">Servers</th>
              <th className="pb-3 text-sm font-semibold text-discord-text-muted">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-discord-dark">
            {auditLogs && auditLogs.length > 0 ? (
              auditLogs.map((log: any, index: number) => (
                <tr key={log.id} data-testid={`audit-log-row-${index}`}>
                  <td className="py-3 text-sm text-discord-text-muted">
                    {new Date(log.createdAt).toLocaleTimeString()}
                  </td>
                  <td className="py-3">
                    {getActionBadge(log.action)}
                  </td>
                  <td className="py-3 text-sm">
                    <div className="flex items-center space-x-2">
                      {log.targetUsername ? (
                        <>
                          <span className="font-medium text-discord-text" data-testid={`text-target-user-${index}`}>
                            {log.targetUsername}
                          </span>
                          <span className="text-discord-text-muted">by {log.moderatorId}</span>
                        </>
                      ) : (
                        <span className="text-discord-text-muted">System</span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 text-sm text-discord-text-muted">
                    {log.serverCount === 0 ? 'All servers' : `${log.serverCount} servers`}
                  </td>
                  <td className="py-3">
                    {getStatusBadge(log.status)}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="py-8 text-center text-discord-text-muted">
                  No audit log entries found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
