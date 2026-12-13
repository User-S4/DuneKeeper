import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { registerSW } from 'virtual:pwa-register';
import './i18n';
import './styles.css';
import { ActivityProvider } from './activity/ActivityContext';
import { AppLayout } from './App';
import { LeaveCleanPage } from './pages/LeaveCleanPage';
import { DevAdvancedPage, DevPage, ModePicker } from './pages/DevPage';
import { MapPage } from './pages/MapPage';
import { RefillLanding, RefillPage } from './pages/RefillPage';
import { RewardsPage } from './pages/RewardsPage';
import { StaffPage } from './pages/StaffPage';
import { RuntimeProvider } from './profile/RuntimeContext';

registerSW({ immediate: true });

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
      { path: 'dev', element: <DevPage /> },
      { path: 'dev/advanced', element: <DevAdvancedPage /> },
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
