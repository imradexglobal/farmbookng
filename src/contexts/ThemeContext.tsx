import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type ThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'farmbook_theme';

interface ChartThemeTokens {
  gridStroke: string;
  axisStroke: string;
  tickFill: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  tooltipLabel: string;
  emerald: string;
  emeraldSoft: string;
  amber: string;
  rose: string;
  sky: string;
  violet: string;
}

interface ThemeContextValue {
  theme: ThemeMode;
  isDark: boolean;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
  chartTheme: ChartThemeTokens;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function readStoredTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyThemeToDocument(theme: ThemeMode) {
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#0B1117' : '#065F46');
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    if (typeof window === 'undefined') return 'dark';
    return readStoredTheme();
  });

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota errors in private browsing.
    }
  }, [theme]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) {
        setThemeState(event.newValue === 'light' ? 'light' : 'dark');
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const chartTheme = useMemo<ChartThemeTokens>(() => {
    if (theme === 'dark') {
      return {
        gridStroke: '#243242',
        axisStroke: '#334458',
        tickFill: '#94A3B8',
        tooltipBg: '#111923',
        tooltipBorder: '#2C3B4E',
        tooltipText: '#F1F5F9',
        tooltipLabel: '#CBD5E1',
        emerald: '#10B981',
        emeraldSoft: 'rgba(16, 185, 129, 0.22)',
        amber: '#F59E0B',
        rose: '#FB7185',
        sky: '#38BDF8',
        violet: '#A78BFA',
      };
    }
    return {
      gridStroke: '#E2E8F0',
      axisStroke: '#CBD5E1',
      tickFill: '#475569',
      tooltipBg: '#FFFFFF',
      tooltipBorder: '#CBD5E1',
      tooltipText: '#0F172A',
      tooltipLabel: '#334155',
      emerald: '#059669',
      emeraldSoft: 'rgba(5, 150, 105, 0.14)',
      amber: '#D97706',
      rose: '#E11D48',
      sky: '#0284C7',
      violet: '#7C3AED',
    };
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, isDark: theme === 'dark', setTheme, toggleTheme, chartTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
