import { RouterProvider, createBrowserRouter } from 'react-router';
import { AppShell } from './components/AppShell';
import { WorkspaceProvider } from './hooks/workspace-context';
import { CoursesPage } from './routes/CoursesPage';
import { HomePage } from './routes/HomePage';
import { OnboardingPage } from './routes/OnboardingPage';
import { SettingsPage } from './routes/SettingsPage';
import { FlashcardsPage, MockExamsPage, NotFoundPage, PlanPage, StudyPage } from './routes/upcoming';

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'onboarding', element: <OnboardingPage /> },
      { path: 'courses', element: <CoursesPage /> },
      { path: 'study', element: <StudyPage /> },
      { path: 'plan', element: <PlanPage /> },
      { path: 'flashcards', element: <FlashcardsPage /> },
      { path: 'mock-exams', element: <MockExamsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return (
    <WorkspaceProvider>
      <RouterProvider router={router} />
    </WorkspaceProvider>
  );
}
