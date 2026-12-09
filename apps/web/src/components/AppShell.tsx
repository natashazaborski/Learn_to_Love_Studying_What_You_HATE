import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useWorkspace } from '../hooks/workspace-context';

const NAV_ITEMS = [
  { to: '/', label: 'Home', end: true },
  { to: '/profile', label: 'Profile' },
  { to: '/courses', label: 'Courses' },
  { to: '/study', label: 'Study' },
  { to: '/plan', label: 'Study plan' },
  { to: '/flashcards', label: 'Flashcards' },
  { to: '/mock-exams', label: 'Mock exams' },
  { to: '/settings', label: 'Settings' },
] as const;

export function AppShell() {
  const { isNewWorkspace, acknowledgeNewWorkspace } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);

  // First run: send the student to the onboarding entry screen once.
  useEffect(() => {
    if (isNewWorkspace) {
      acknowledgeNewWorkspace();
      if (location.pathname === '/') void navigate('/onboarding', { replace: true });
    }
  }, [isNewWorkspace, acknowledgeNewWorkspace, location.pathname, navigate]);

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="border-b border-stone-200 bg-white/80 dark:border-stone-800 dark:bg-stone-900/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <NavLink to="/" className="font-semibold tracking-tight">
            Study Coach <span className="ml-1 rounded bg-stone-200 px-1.5 py-0.5 text-xs font-normal text-stone-700 dark:bg-stone-800 dark:text-stone-300">working title</span>
          </NavLink>
          <button
            type="button"
            className="btn-secondary md:hidden"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen((open) => !open)}
          >
            Menu
          </button>
          <nav id="main-nav" aria-label="Main" className={`${menuOpen ? 'block' : 'hidden'} absolute left-0 right-0 top-14 z-40 border-b border-stone-200 bg-white p-2 md:static md:block md:border-0 md:bg-transparent md:p-0 dark:border-stone-800 dark:bg-stone-900 md:dark:bg-transparent`}>
            <ul className="flex flex-col gap-1 md:flex-row md:gap-1">
              {NAV_ITEMS.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={'end' in item ? item.end : false}
                    onClick={() => setMenuOpen(false)}
                    className={({ isActive }) =>
                      `block rounded-md px-3 py-2 text-sm ${isActive ? 'bg-stone-200 font-medium text-stone-900 dark:bg-stone-800 dark:text-stone-50' : 'text-stone-600 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-800'}`
                    }
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
