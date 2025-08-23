import { useQuery } from "@tanstack/react-query";
import { Settings, RefreshCw, Filter, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function ServerList() {
  const { data: servers, isLoading } = useQuery({
    queryKey: ['/api/servers'],
  });

  if (isLoading) {
    return (
      <div className="bg-discord-card rounded-xl p-6">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-xl font-bold text-discord-text-bright">Connected Servers</h3>
        </div>
        <div className="space-y-3">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="p-4 bg-discord-dark rounded-lg animate-pulse">
              <div className="flex items-center space-x-4">
                <div className="w-12 h-12 bg-discord-card rounded-xl"></div>
                <div className="flex-1">
                  <div className="h-4 bg-discord-card rounded w-1/3 mb-2"></div>
                  <div className="h-3 bg-discord-card rounded w-1/4"></div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-discord-card rounded-xl p-6">
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-xl font-bold text-discord-text-bright" data-testid="text-servers-title">
          Connected Servers
        </h3>
        <div className="flex items-center space-x-2">
          <Button
            variant="ghost"
            size="sm"
            className="text-discord-text-muted hover:text-discord-text p-2"
            data-testid="button-refresh-servers"
          >
            <RefreshCw className="w-4 h-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-discord-text-muted hover:text-discord-text p-2"
            data-testid="button-filter-servers"
          >
            <Filter className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="space-y-3">
        {servers && Array.isArray(servers) && servers.length > 0 ? (
          servers.map((server: any) => (
            <div
              key={server.id}
              className="flex items-center justify-between p-4 bg-discord-dark rounded-lg hover:bg-opacity-80 transition-all"
              data-testid={`card-server-${server.id}`}
            >
              <div className="flex items-center space-x-4">
                <img
                  src={server.icon ? `https://cdn.discordapp.com/icons/${server.discordId}/${server.icon}.png` : '/api/placeholder/48/48'}
                  alt={`${server.name} icon`}
                  className="w-12 h-12 rounded-xl"
                />
                <div>
                  <h4 className="font-semibold text-discord-text-bright" data-testid={`text-server-name-${server.id}`}>
                    {server.name}
                  </h4>
                  <p className="text-sm text-discord-text-muted">
                    {server.memberCount.toLocaleString()} members
                  </p>
                </div>
              </div>
              <div className="flex items-center space-x-4">
                <div className="flex items-center space-x-2">
                  <div className={`w-2 h-2 rounded-full ${server.isConnected ? 'bg-status-online' : 'bg-status-error'}`}></div>
                  <span className="text-sm text-discord-text-muted">
                    {server.isConnected ? 'Online' : 'Offline'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-discord-blue hover:text-discord-blue-hover"
                  data-testid={`button-server-settings-${server.id}`}
                >
                  <Settings className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))
        ) : (
          <div className="text-center py-8">
            <p className="text-discord-text-muted mb-4">No servers connected yet</p>
          </div>
        )}

        <Button
          variant="outline"
          className="w-full mt-4 py-3 border-2 border-dashed border-discord-text-muted text-discord-text-muted hover:border-discord-blue hover:text-discord-blue transition-colors"
          onClick={() => window.open('https://discord.com/oauth2/authorize?client_id=1356359432338145330&permissions=8&scope=bot%20applications.commands', '_blank')}
          data-testid="button-add-new-server"
        >
          <Plus className="w-4 h-4 mr-2" />
          Add New Server
        </Button>
      </div>
    </div>
  );
}
