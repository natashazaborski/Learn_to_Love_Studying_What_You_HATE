import { Link } from 'react-router';

interface UpcomingFeatureProps {
  title: string;
  phase: string;
  description: string;
  bullets: string[];
}

/** Honest placeholder for routes whose functionality has not been built yet. */
export function UpcomingFeature({ title, phase, description, bullets }: UpcomingFeatureProps) {
  return (
    <section aria-labelledby="upcoming-title" className="space-y-6">
      <div>
        <p className="text-sm font-medium uppercase tracking-wide text-stone-500">Upcoming · {phase}</p>
        <h1 id="upcoming-title" className="mt-1 text-3xl font-semibold tracking-tight">
          {title}
        </h1>
        <p className="mt-3 max-w-2xl text-stone-700 dark:text-stone-300">{description}</p>
      </div>
      <div className="card max-w-2xl">
        <h2 className="font-medium">Not available yet</h2>
        <p className="muted mt-1">This page is a placeholder. Nothing here is simulated or stored. It will:</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-stone-700 dark:text-stone-300">
          {bullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      </div>
      <Link to="/courses" className="btn-secondary">
        Manage your courses
      </Link>
    </section>
  );
}
