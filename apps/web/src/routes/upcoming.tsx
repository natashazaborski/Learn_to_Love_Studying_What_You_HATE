import { Link } from 'react-router';
import { UpcomingFeature } from '../components/UpcomingFeature';

export function StudyPage() {
  return (
    <UpcomingFeature
      title="Study workspace"
      phase="Phase 03"
      description="The coach will choose the next activity for you: teach one idea through something you care about, ask you to explain it, check your answer and follow up."
      bullets={[
        'Present one explanation or question at a time, chosen by the coach',
        'Accept typed answers (and photos of handwritten work later)',
        'Grade against a rubric and target follow-up questions at gaps',
        'Test recall without the personalised analogy',
      ]}
    />
  );
}

export function PlanPage() {
  return (
    <UpcomingFeature
      title="Study plan"
      phase="Phase 05"
      description="A schedule built backwards from your exam date and the time you have available, adjusted after every session."
      bullets={['Plan around your exam date and availability', 'Prioritise due reviews and weak prerequisites', 'Replan transparently when sessions are missed']}
    />
  );
}

export function FlashcardsPage() {
  return (
    <UpcomingFeature
      title="Flashcards"
      phase="Phase 05"
      description="Cue cards created from course facts and your own mistakes, presented automatically when they are due."
      bullets={['Generate cards from concepts and misconceptions', 'Schedule spaced reviews', 'Distinguish free recall from recognition']}
    />
  );
}

export function MockExamsPage() {
  return (
    <UpcomingFeature
      title="Mock exams"
      phase="Phase 07"
      description="Timed practice exams aligned to your course scope, followed by targeted remediation."
      bullets={['Fresh questions in exam language', 'Answers withheld until submission', 'Errors feed back into your study plan']}
    />
  );
}

export function NotFoundPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <Link to="/" className="btn-secondary">
        Go home
      </Link>
    </div>
  );
}
