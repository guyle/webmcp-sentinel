import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./lib/auth-context.js";
import { ProtectedRoute } from "./components/ProtectedRoute.js";
import { Layout } from "./components/Layout.js";
import { LoginPage } from "./pages/LoginPage.js";
import { DemosPage } from "./pages/DemosPage.js";
import { DashboardPage } from "./pages/DashboardPage.js";
import { DeploymentsPage } from "./pages/DeploymentsPage.js";
import { IncidentsPage } from "./pages/IncidentsPage.js";
import { ApprovalReviewPage } from "./pages/ApprovalReviewPage.js";
import { AuditTracePage } from "./pages/AuditTracePage.js";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/demos" element={<DemosPage />} />
              <Route path="/deployments" element={<DeploymentsPage />} />
              <Route path="/incidents" element={<IncidentsPage />} />
              <Route path="/approvals/:id" element={<ApprovalReviewPage />} />
              <Route path="/audit" element={<AuditTracePage />} />
            </Route>
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
