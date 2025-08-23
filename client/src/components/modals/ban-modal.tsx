import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { X } from "lucide-react";

interface BanModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function BanModal({ isOpen, onClose }: BanModalProps) {
  const [formData, setFormData] = useState({
    userIdOrTag: "",
    reason: "",
    notifyServers: false,
  });

  const { toast } = useToast();
  const queryClient = useQueryClient();

  const banMutation = useMutation({
    mutationFn: async (data: { discordUserId: string; username: string; reason: string }) => {
      const response = await apiRequest("POST", "/api/moderation/ban", data);
      return response.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Global Ban Successful",
        description: `User banned across ${data.syncResult.successful.length} servers${data.syncResult.failed.length > 0 ? ` (${data.syncResult.failed.length} failed)` : ''}.`,
      });
      
      // Invalidate relevant queries
      queryClient.invalidateQueries({ queryKey: ['/api/dashboard/stats'] });
      queryClient.invalidateQueries({ queryKey: ['/api/audit-logs'] });
      queryClient.invalidateQueries({ queryKey: ['/api/moderation/bans'] });
      
      // Reset form and close modal
      setFormData({ userIdOrTag: "", reason: "", notifyServers: false });
      onClose();
    },
    onError: (error) => {
      toast({
        title: "Ban Failed",
        description: error instanceof Error ? error.message : "Failed to ban user",
        variant: "destructive",
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!formData.userIdOrTag.trim()) {
      toast({
        title: "Invalid Input",
        description: "Please enter a user ID or tag",
        variant: "destructive",
      });
      return;
    }

    // Parse user ID or tag
    let discordUserId = "";
    let username = "";

    if (formData.userIdOrTag.includes("#")) {
      // User tag format (Username#1234)
      username = formData.userIdOrTag;
      // For simplicity, we'll need the Discord ID. In a real app, you'd resolve this.
      toast({
        title: "Feature Limitation",
        description: "Please use Discord User ID instead of username#discriminator",
        variant: "destructive",
      });
      return;
    } else if (/^\d{17,19}$/.test(formData.userIdOrTag)) {
      // Discord ID format
      discordUserId = formData.userIdOrTag;
      username = `User#${discordUserId.slice(-4)}`;
    } else {
      toast({
        title: "Invalid Format",
        description: "Please enter a valid Discord User ID (17-19 digits)",
        variant: "destructive",
      });
      return;
    }

    banMutation.mutate({
      discordUserId,
      username,
      reason: formData.reason || "No reason provided",
    });
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="bg-discord-card text-discord-text border-discord-darker max-w-md">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg font-bold text-discord-text-bright" data-testid="text-ban-modal-title">
              Global Ban User
            </DialogTitle>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="text-discord-text-muted hover:text-discord-text p-1 h-auto"
              data-testid="button-close-ban-modal"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="userIdOrTag" className="block text-sm font-medium text-discord-text mb-2">
              User ID or Tag
            </Label>
            <Input
              id="userIdOrTag"
              type="text"
              placeholder="123456789012345678 or Username#1234"
              value={formData.userIdOrTag}
              onChange={(e) => setFormData(prev => ({ ...prev, userIdOrTag: e.target.value }))}
              className="bg-discord-dark border-discord-darker text-discord-text placeholder-discord-text-muted focus:border-discord-blue"
              data-testid="input-user-id-tag"
            />
          </div>

          <div>
            <Label htmlFor="reason" className="block text-sm font-medium text-discord-text mb-2">
              Reason
            </Label>
            <Textarea
              id="reason"
              placeholder="Enter ban reason..."
              value={formData.reason}
              onChange={(e) => setFormData(prev => ({ ...prev, reason: e.target.value }))}
              className="bg-discord-dark border-discord-darker text-discord-text placeholder-discord-text-muted focus:border-discord-blue h-20 resize-none"
              data-testid="textarea-ban-reason"
            />
          </div>

          <div className="flex items-center space-x-2">
            <Checkbox
              id="notifyServers"
              checked={formData.notifyServers}
              onCheckedChange={(checked) => setFormData(prev => ({ ...prev, notifyServers: !!checked }))}
              className="border-discord-text-muted"
              data-testid="checkbox-notify-servers"
            />
            <Label htmlFor="notifyServers" className="text-sm text-discord-text">
              Notify server moderators
            </Label>
          </div>

          <div className="flex space-x-3 pt-4">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="flex-1 bg-discord-dark hover:bg-opacity-80 text-discord-text"
              data-testid="button-cancel-ban"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={banMutation.isPending}
              className="flex-1 bg-status-error hover:bg-opacity-80 text-white font-semibold"
              data-testid="button-execute-ban"
            >
              {banMutation.isPending ? "Banning..." : "Ban User"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
