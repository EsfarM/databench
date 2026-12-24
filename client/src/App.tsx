import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './core/AppShell';
import { ThemeProvider } from './core/ThemeContext';
import { PlannedModulePreview } from './modules/roadmap/PlannedModulePreview';
import { PlanDiffPage } from './modules/plan-diff/PlanDiffPage';
import { SqlLabPage } from './modules/sql-lab/SqlLabPage';
import { WarehouseExplorerPage } from './modules/warehouse/WarehouseExplorerPage';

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
