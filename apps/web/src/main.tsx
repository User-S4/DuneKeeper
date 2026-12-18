import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { registerSW } from 'virtual:pwa-register';
import './i18n';
import './styles.css';
import { ActivityProvider } from './activity/ActivityContext';
import { AppLayout } from './App';
import { LeaveCleanPage } from './pages/LeaveCleanPage';
import { DevAdvancedPage, DevOnly, DevPage, ModePicker } from './pages/DevPage';
import { MapPage } from './pages/MapPage';
import { RefillLanding, RefillPage } from './pages/RefillPage';
import { RewardsPage } from './pages/RewardsPage';
import { StaffPage } from './pages/StaffPage';
import { RuntimeProvider } from './profile/RuntimeContext';
import { applyTheme } from './lib/theme';

applyTheme();
registerSW({ immediate: true });
// Server data is kept by the app itself now (lib/offline.ts); drop the copy older versions made.
if ('caches' in window) void caches.delete('api-data');

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <MapPage /> },
      { path: 'refill', element: <RefillPage /> },
      { path: 'r/:token', element: <RefillLanding /> },
      { path: 'leave-clean', element: <LeaveCleanPage /> },
      { path: 'rewards', element: <RewardsPage /> },
      { path: 'staff', element: <StaffPage /> },
      { path: 'mode', element: <ModePicker /> },
      { path: 'dev', element: <DevOnly><DevPage /></DevOnly> },
      { path: 'dev/advanced', element: <DevOnly><DevAdvancedPage /></DevOnly> },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RuntimeProvider>
      <ActivityProvider>
        <RouterProvider router={router} />
      </ActivityProvider>
    </RuntimeProvider>
  </StrictMode>,
);
