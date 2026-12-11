import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';

interface ThemeToggleProps {
  variant?: 'icon' | 'segmented' | 'pill';
  inverse?: boolean;
  className?: string;
}

export function ThemeToggle({ variant = 'pill', inverse = false, className = '' }: ThemeToggleProps) {
  const { theme, isDark, setTheme, toggleTheme } = useTheme();

  if (variant === 'segmented') {
    return (
      <div
        role="group"
        aria-label="Theme mode"
        className={`grid grid-cols-2 rounded-lg border p-0.5 text-xs font-semibold ${
          inverse
            ? 'border-white/15 bg-black/20 text-emerald-100'
            : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300'
        } ${className}`}
      >
        <button
          type="button"
          onClick={() => setTheme('dark')}
          aria-pressed={isDark}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 transition ${
            isDark
              ? inverse
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
              : 'hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Moon className="h-3.5 w-3.5" />
          <span>Dark</span>
        </button>
        <button
          type="button"
          onClick={() => setTheme('light')}
          aria-pressed={!isDark}
          className={`flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 transition ${
            !isDark
              ? inverse
                ? 'bg-white text-emerald-950 shadow-xs'
                : 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
              : 'hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Sun className="h-3.5 w-3.5" />
          <span>Light</span>
        </button>
      </div>
    );
  }

  if (variant === 'icon') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
        className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border transition ${
          inverse
            ? 'border-white/15 bg-white/10 text-white hover:bg-white/20'
            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700'
        } ${className}`}
      >
        {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-700" />}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      title={`Current theme: ${theme === 'dark' ? 'Dark Mode' : 'Light Mode'}. Click to switch.`}
      className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
        inverse
          ? 'border-white/15 bg-white/10 text-white hover:bg-white/20'
          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#17212E] dark:text-slate-200 dark:hover:bg-slate-800'
      } ${className}`}
    >
      {isDark ? (
        <>
          <Sun className="h-3.5 w-3.5 text-amber-400" />
          <span>Light</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5 text-emerald-700" />
          <span>Dark</span>
        </>
      )}
    </button>
  );
}
