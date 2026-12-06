import { Navigate, Route, Routes } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { CodingBridgePage } from '../pages/CodingBridgePage';
import { IntegrationsPage } from '../pages/IntegrationsPage';
import { UsersPage } from '../pages/UsersPage';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<DashboardLayout />}>
        <Route path="/" element={<Navigate to="/integrations" replace />} />
        <Route path="/integrations" element={<IntegrationsPage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/bridge" element={<CodingBridgePage />} />
      </Route>
    </Routes>
  );
}
