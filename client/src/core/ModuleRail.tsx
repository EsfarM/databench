import { NavLink } from 'react-router-dom';
import { Layers, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { WORKBENCH_MODULES } from './moduleRegistry';

interface ModuleRailProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export function ModuleRail({ collapsed, onToggleCollapse }: ModuleRailProps) {
  const activeModules = WORKBENCH_MODULES.filter((m) => m.status === 'active');
  const plannedModules = WORKBENCH_MODULES.filter((m) => m.status === 'planned');

  return (
    <aside
      className={`flex shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-200 dark:border-slate-800/80 dark:bg-[#0e1420] ${
        collapsed ? 'w-16' : 'w-60'
      }`}
    >
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-3 dark:border-slate-800/80">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-indigo-600 text-white shadow-sm">
            <Layers className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-slate-900 dark:text-white">
                DataBench
              </div>
              <div className="truncate text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Workbench v1
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Navigation modules */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4" aria-label="Modules">
        <div>
          {!collapsed && (
            <div className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Active Modules
            </div>
          )}
          <div className="space-y-1">
            {activeModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <NavLink
                  key={mod.id}
                  to={mod.route}
                  title={collapsed ? mod.name : undefined}
                  className={({ isActive }) =>
                    `group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                      isActive
                        ? 'bg-cyan-500/10 text-cyan-700 ring-1 ring-cyan-500/20 dark:bg-cyan-500/15 dark:text-cyan-300 dark:ring-cyan-400/20'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
                    }`
                  }
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{mod.name}</span>}
                  </span>
                  {!collapsed && mod.badge && (
                    <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      {mod.badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </div>
        </div>

        <div>
          {!collapsed && (
            <div className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Roadmap Modules
            </div>
          )}
          <div className="space-y-1">
            {plannedModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <NavLink
                  key={mod.id}
                  to={mod.route}
                  title={collapsed ? `${mod.name} (Planned)` : undefined}
                  className={({ isActive }) =>
                    `group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                      isActive
                        ? 'bg-indigo-500/10 text-indigo-700 ring-1 ring-indigo-500/20 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-200'
                    }`
                  }
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 opacity-80" />
                    {!collapsed && <span className="truncate">{mod.name}</span>}
                  </span>
                  {!collapsed && mod.badge && (
                    <span className="shrink-0 rounded-full border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-400">
                      {mod.badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </div>
        </div>
      </nav>

      {/* Footer schema badge */}
      {!collapsed && (
        <div className="border-t border-slate-200 p-3 dark:border-slate-800/80">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
            <div className="font-medium text-slate-700 dark:text-slate-300">
              Shared Schemas
            </div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-[10px]">
              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-700 dark:text-cyan-300">
                warehouse
              </span>
              <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-700 dark:text-indigo-300">
                workbench
              </span>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
