import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Templates from './pages/Templates';
import Customers from './pages/Customers';
import SendNotification from './pages/SendNotification';
import Settings from './pages/Settings';
import SystemSettings from './pages/SystemSettings';
import Login from './pages/Login';
import Register from './pages/Register';
import LineUsers from './pages/LineUsers';
import UserManagement from './pages/UserManagement';
import UserApplications from './pages/UserApplications';
import InviteUsers from './pages/InviteUsers';
import ActivityLogs from './pages/ActivityLogs';
import LogApiTokens from './pages/LogApiTokens';
import WebhookLogs from './pages/WebhookLogs';
import UserSendStats from './pages/UserSendStats';
import DuplicateSendLogs from './pages/DuplicateSendLogs';
import MediaManagement from './pages/MediaManagement';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';

const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return null; // Or a loading spinner
  if (!user) return <Navigate to="/login" />;
  return <Layout>{children}</Layout>;
};

const PublicRoute = ({ children }) => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (user) return <Navigate to="/" />;
  return children;
};

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
      <Route path="/register" element={<PublicRoute><Register /></PublicRoute>} />

      <Route path="/" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
      <Route path="/templates" element={<ProtectedRoute><Templates /></ProtectedRoute>} />
      <Route path="/customers" element={<ProtectedRoute><Customers /></ProtectedRoute>} />
      <Route path="/send" element={<ProtectedRoute><SendNotification /></ProtectedRoute>} />
      <Route path="/line-users" element={<ProtectedRoute><LineUsers /></ProtectedRoute>} />
      <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
      <Route path="/system-settings" element={<ProtectedRoute><SystemSettings /></ProtectedRoute>} />
      <Route path="/invite" element={<ProtectedRoute><InviteUsers /></ProtectedRoute>} />
      <Route path="/users" element={<ProtectedRoute><UserManagement /></ProtectedRoute>} />
      <Route path="/applications" element={<ProtectedRoute><UserApplications /></ProtectedRoute>} />
      <Route path="/activity-logs" element={<ProtectedRoute><ActivityLogs /></ProtectedRoute>} />
      <Route path="/webhook-logs" element={<ProtectedRoute><WebhookLogs /></ProtectedRoute>} />
      <Route path="/user-send-stats" element={<ProtectedRoute><UserSendStats /></ProtectedRoute>} />
      <Route path="/duplicate-send-logs" element={<ProtectedRoute><DuplicateSendLogs /></ProtectedRoute>} />
      <Route path="/media-management" element={<ProtectedRoute><MediaManagement /></ProtectedRoute>} />
      <Route path="/log-tokens" element={<ProtectedRoute><LogApiTokens /></ProtectedRoute>} />
    </Routes>
  );
}

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <Router>
          <AppRoutes />
        </Router>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
