import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import Sidebar from "@/components/dashboard/sidebar";
import StatsCards from "@/components/dashboard/stats-cards";
import ServerList from "@/components/dashboard/server-list";
import QuickActions from "@/components/dashboard/quick-actions";
import AuditLog from "@/components/dashboard/audit-log";
import BanModal from "@/components/modals/ban-modal";
import { useState } from "react";
import { Globe } from "lucide-react";

export default function Dashboard() {
  const { user, isLoading } = useAuth();
  const [isBanModalOpen, setIsBanModalOpen] = useState(false);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-discord-dark">
        <div className="text-center">
          <div className="w-12 h-12 bg-discord-blue rounded-full flex items-center justify-center mx-auto mb-4">
            <Globe className="w-6 h-6 text-discord-darker" />
          </div>
          <p className="text-discord-text">Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-discord-dark">
        <div className="text-center max-w-md mx-4">
          <div className="w-16 h-16 bg-discord-blue rounded-full flex items-center justify-center mx-auto mb-6">
            <Globe className="w-8 h-8 text-discord-darker" />
          </div>
          <h1 className="text-3xl font-bold text-discord-text-bright mb-4">OmniBan</h1>
          <p className="text-discord-text-muted mb-8">
            Unified Discord moderation across all your servers. Sign in to get started.
          </p>
          <Button
            onClick={() => window.location.href = '/api/auth/discord'}
            className="bg-discord-blue hover:bg-discord-blue-hover text-discord-darker font-semibold px-6 py-3"
            data-testid="button-login-discord"
          >
            <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24" fill="currentColor">
              <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515a.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0a12.64 12.64 0 0 0-.617-1.25a.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057a19.9 19.9 0 0 0 5.993 3.03a.078.078 0 0 0 .084-.028a14.09 14.09 0 0 0 1.226-1.994a.076.076 0 0 0-.041-.106a13.107 13.107 0 0 1-1.872-.892a.077.077 0 0 1-.008-.128a10.2 10.2 0 0 0 .372-.292a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127a12.299 12.299 0 0 1-1.873.892a.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028a19.839 19.839 0 0 0 6.002-3.03a.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
            </svg>
            Sign in with Discord
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex bg-discord-dark">
      <Sidebar onOpenBanModal={() => setIsBanModalOpen(true)} />
      
      <main className="flex-1 overflow-y-auto">
        {/* Header */}
        <header className="bg-discord-darker border-b border-discord-card px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold text-discord-text-bright" data-testid="text-dashboard-title">
                Dashboard Overview
              </h2>
              <p className="text-discord-text-muted">Manage your cross-server moderation</p>
            </div>
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-3">
                <img
                  src={user.avatar ? `https://cdn.discordapp.com/avatars/${user.discordId}/${user.avatar}.png` : '/api/placeholder/40/40'}
                  alt="User avatar"
                  className="w-10 h-10 rounded-full"
                  data-testid="img-user-avatar"
                />
                <div className="text-sm">
                  <p className="font-semibold text-discord-text-bright" data-testid="text-username">
                    {user.username}#{user.discriminator}
                  </p>
                  <p className="text-discord-text-muted">Server Owner</p>
                </div>
              </div>
              <Button
                onClick={() => window.open('https://discord.com/oauth2/authorize?client_id=1356359432338145330&permissions=8&scope=bot%20applications.commands', '_blank')}
                className="bg-discord-blue hover:bg-discord-blue-hover text-discord-darker font-semibold"
                data-testid="button-add-server"
              >
                <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                Add Server
              </Button>
            </div>
          </div>
        </header>

        {/* Dashboard Content */}
        <div className="p-6 space-y-6">
          <StatsCards />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <ServerList />
            </div>
            <div className="space-y-6">
              <QuickActions onOpenBanModal={() => setIsBanModalOpen(true)} />
            </div>
          </div>

          <AuditLog />
        </div>
      </main>

      <BanModal 
        isOpen={isBanModalOpen} 
        onClose={() => setIsBanModalOpen(false)} 
      />
    </div>
  );
}
