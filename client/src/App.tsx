import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AppShell } from './core/AppShell';
import { ThemeProvider } from './core/ThemeContext';
import { PlannedModulePreview } from './modules/roadmap/PlannedModulePreview';
import { PlanDiffPage } from './modules/plan-diff/PlanDiffPage';
import { SqlLabPage } from './modules/sql-lab/SqlLabPage';
import { WarehouseExplorerPage } from './modules/warehouse/WarehouseExplorerPage';

// Lazy-load Schema Sandbox so visitors on /sql-lab or /plan-diff never download the PGlite WASM bundle
const SchemaSandboxPage = lazy(
  () => import('./modules/sandbox/SchemaSandboxPage')
);

function SandboxRouteFallback() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="inline-flex items-center gap-2.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading local Postgres WASM engine...</span>
      </div>
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<Navigate to="/sql-lab" replace />} />
            <Route path="/sql-lab" element={<SqlLabPage />} />
            <Route path="/sql-lab/run/:runId" element={<SqlLabPage />} />
            <Route path="/plan-diff" element={<PlanDiffPage />} />
            <Route
              path="/sandbox"
              element={
                <Suspense fallback={<SandboxRouteFallback />}>
                  <SchemaSandboxPage />
                </Suspense>
              }
            />
            <Route path="/warehouse" element={<WarehouseExplorerPage />} />
            <Route
              path="/roadmap/etl-lab"
              element={<PlannedModulePreview moduleId="etl-lab" />}
            />
            <Route
              path="/roadmap/quality"
              element={<PlannedModulePreview moduleId="quality" />}
            />
            <Route path="*" element={<Navigate to="/sql-lab" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </ThemeProvider>
  );
}

export default App;
