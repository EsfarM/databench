import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { HealthResponse } from '../types/databench';
import { ModuleRail } from './ModuleRail';
import { TopBar } from './TopBar';

export interface WorkbenchOutletContext {
  health: HealthResponse | null;
  refreshHealth: () => Promise<void>;
  challengeModalSignal: number;
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [challengeModalSignal, setChallengeModalSignal] = useState(0);

  const navigate = useNavigate();
  const location = useLocation();

  const refreshHealth = useCallback(async () => {
    try {
      const data = await api.getHealth();
      setHealth(data);
      setHealthError(null);
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to reach API');
    }
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  const handleQuickLoadChallenge = () => {
    if (!location.pathname.startsWith('/sql-lab')) {
      navigate('/sql-lab', { state: { openChallenges: true } });
    } else {
      setChallengeModalSignal((n) => n + 1);
    }
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#0b0f17] dark:text-slate-100">
      <ModuleRail
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar
          health={health}
          healthError={healthError}
          onQuickLoadChallenge={handleQuickLoadChallenge}
        />
        <main className="flex-1 overflow-y-auto">
          <Outlet
            context={
              {
                health,
                refreshHealth,
                challengeModalSignal,
              } satisfies WorkbenchOutletContext
            }
          />
        </main>
      </div>
    </div>
  );
}
