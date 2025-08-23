import { useEffect } from "react";
import { useLocation } from "wouter";
import { Globe } from "lucide-react";

export default function AuthCallback() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    // Redirect to dashboard after successful authentication
    const timer = setTimeout(() => {
      setLocation("/dashboard");
    }, 1000);

    return () => clearTimeout(timer);
  }, [setLocation]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-discord-dark">
      <div className="text-center">
        <div className="w-16 h-16 bg-discord-blue rounded-full flex items-center justify-center mx-auto mb-6 animate-pulse">
          <Globe className="w-8 h-8 text-discord-darker" />
        </div>
        <h1 className="text-2xl font-bold text-discord-text-bright mb-2">
          Authentication Successful
        </h1>
        <p className="text-discord-text-muted">
          Redirecting to your dashboard...
        </p>
      </div>
    </div>
  );
}
