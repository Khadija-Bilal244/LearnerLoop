import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { GuestOnly, RequireRole } from '@/components/layout/Guards';
import { PageLoader } from '@/components/ui';
import { ACCESS } from '@/lib/access';

const LandingPage = lazy(() => import('@/pages/public/LandingPage'));
const LoginPage = lazy(() => import('@/pages/public/LoginPage'));
const RegisterPage = lazy(() => import('@/pages/public/RegisterPage'));
const NotFoundPage = lazy(() => import('@/pages/public/NotFoundPage'));

const HomePage = lazy(() => import('@/pages/student/HomePage'));
const TopicPage = lazy(() => import('@/pages/student/TopicPage'));
const PracticePage = lazy(() => import('@/pages/student/PracticePage'));
const ClassInsightsPage = lazy(() => import('@/pages/researcher/ClassInsightsPage'));
const ConsentPage = lazy(() => import('@/pages/student/ConsentPage'));
const AssessmentPage = lazy(() => import('@/pages/student/AssessmentPage'));
const LearningSessionPage = lazy(() => import('@/pages/student/LearningSessionPage'));
const ProgressPage = lazy(() => import('@/pages/student/ProgressPage'));
const PrivacyPage = lazy(() => import('@/pages/student/PrivacyPage'));

const OverviewPage = lazy(() => import('@/pages/researcher/OverviewPage'));
const ParticipantsPage = lazy(() => import('@/pages/researcher/ParticipantsPage'));
const SessionsPage = lazy(() => import('@/pages/researcher/SessionsPage'));
const DecisionsPage = lazy(() => import('@/pages/researcher/DecisionsPage'));
const ContentPage = lazy(() => import('@/pages/researcher/ContentPage'));
const StudyContentPage = lazy(() => import('@/pages/researcher/StudyContentPage'));
const ModelsPage = lazy(() => import('@/pages/researcher/ModelsPage'));
const ExportPage = lazy(() => import('@/pages/researcher/ExportPage'));
const AuditPage = lazy(() => import('@/pages/researcher/AuditPage'));

const UsersPage = lazy(() => import('@/pages/admin/UsersPage'));
const ConfigPage = lazy(() => import('@/pages/admin/ConfigPage'));
const HealthPage = lazy(() => import('@/pages/admin/HealthPage'));
const LogsPage = lazy(() => import('@/pages/admin/LogsPage'));

export default function App() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>

        <Route element={<RequireRole roles={['student']} />}>
          {/* Focus layouts without the sidebar */}
          <Route path="/learn/test/:kind" element={<AssessmentPage />} />
          <Route path="/learn/session" element={<LearningSessionPage />} />
          <Route path="/learn/practice" element={<PracticePage />} />
          <Route element={<AppShell />}>
            <Route path="/learn" element={<HomePage />} />
            <Route path="/learn/topics/:topicId" element={<TopicPage />} />
            <Route path="/learn/consent" element={<ConsentPage />} />
            <Route path="/learn/progress" element={<ProgressPage />} />
            <Route path="/learn/privacy" element={<PrivacyPage />} />
          </Route>
        </Route>

        <Route element={<RequireRole roles={ACCESS.classInsights} />}>
          <Route element={<AppShell />}>
            <Route path="/teach" element={<ClassInsightsPage />} />
          </Route>
        </Route>
        <Route element={<RequireRole roles={ACCESS.content} />}>
          <Route element={<AppShell />}>
            <Route path="/teach/content" element={<ContentPage />} />
          </Route>
        </Route>
        <Route element={<RequireRole roles={ACCESS.studyContent} />}>
          <Route element={<AppShell />}>
            <Route path="/research/content" element={<StudyContentPage />} />
          </Route>
        </Route>

        <Route element={<RequireRole roles={ACCESS.studyOverview} />}>
          <Route element={<AppShell />}>
            <Route path="/research" element={<OverviewPage />} />
            <Route path="/research/audit" element={<AuditPage />} />
          </Route>
        </Route>
        <Route element={<RequireRole roles={ACCESS.study} />}>
          <Route element={<AppShell />}>
            <Route path="/research/participants" element={<ParticipantsPage />} />
            <Route path="/research/sessions" element={<SessionsPage />} />
            <Route path="/research/decisions" element={<DecisionsPage />} />
            <Route path="/research/models" element={<ModelsPage />} />
            <Route path="/research/export" element={<ExportPage />} />
          </Route>
        </Route>

        <Route element={<RequireRole roles={ACCESS.platform} />}>
          <Route element={<AppShell />}>
            <Route path="/admin" element={<UsersPage />} />
            <Route path="/admin/config" element={<ConfigPage />} />
            <Route path="/admin/health" element={<HealthPage />} />
            <Route path="/admin/models" element={<ModelsPage />} />
            <Route path="/admin/logs" element={<LogsPage />} />
          </Route>
        </Route>

        <Route path="/home" element={<Navigate to="/" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
