import { RouterProvider, createBrowserRouter } from 'react-router';
import { AppShell } from './components/AppShell';
import { ServicesProvider } from './hooks/services-context';
import { WorkspaceProvider } from './hooks/workspace-context';
import { HomePage } from './routes/HomePage';
import { OnboardingPage } from './routes/OnboardingPage';
import { SettingsPage } from './routes/SettingsPage';
import { ConceptDetail } from './routes/courses/ConceptDetail';
import { CourseConcepts } from './routes/courses/CourseConcepts';
import { CourseCoverage } from './routes/courses/CourseCoverage';
import { CourseDocuments } from './routes/courses/CourseDocuments';
import { CourseExam } from './routes/courses/CourseExam';
import { CourseGraph } from './routes/courses/CourseGraph';
import { CourseLayout } from './routes/courses/CourseLayout';
import { CourseOverview } from './routes/courses/CourseOverview';
import { CoursesPage } from './routes/courses/CoursesPage';
import { NewCoursePage } from './routes/courses/NewCoursePage';
import { ProfileImportPage } from './routes/profile/ProfileImportPage';
import { ProfileInterviewPage } from './routes/profile/ProfileInterviewPage';
import { ProfilePage } from './routes/profile/ProfilePage';
import { ProfileReviewPage } from './routes/profile/ProfileReviewPage';
import { FlashcardsPage, MockExamsPage, NotFoundPage, PlanPage, StudyPage } from './routes/upcoming';

const router = createBrowserRouter([
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'onboarding', element: <OnboardingPage /> },
      { path: 'profile', element: <ProfilePage /> },
      { path: 'profile/import', element: <ProfileImportPage /> },
      { path: 'profile/interview', element: <ProfileInterviewPage /> },
      { path: 'profile/review/:draftId', element: <ProfileReviewPage /> },
      { path: 'courses', element: <CoursesPage /> },
      { path: 'courses/new', element: <NewCoursePage /> },
      {
        path: 'courses/:courseId',
        element: <CourseLayout />,
        children: [
          { index: true, element: <CourseOverview /> },
          { path: 'documents', element: <CourseDocuments /> },
          { path: 'concepts', element: <CourseConcepts /> },
          { path: 'concepts/:conceptId', element: <ConceptDetail /> },
          { path: 'graph', element: <CourseGraph /> },
          { path: 'coverage', element: <CourseCoverage /> },
          { path: 'exam', element: <CourseExam /> },
        ],
      },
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
      {/* ServicesProvider recreates its services when the workspace id changes (e.g. after a reset),
          without remounting the router, so page state such as confirmation notices is preserved. */}
      <ServicesProvider>
        <RouterProvider router={router} />
      </ServicesProvider>
    </WorkspaceProvider>
  );
}
