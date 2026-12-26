import { useEffect, useState } from 'react';
import type { ThemePreference } from '../../shared/types.ts';

const STORAGE_KEY = 'xqelon_theme_preference';

function readStoredTheme(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {
    // Ignore storage access errors in restricted iframe contexts.
  }
  return 'system';
}

function resolveEffectiveDark(pref: ThemePreference): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    typeof window === 'undefined' ? 'system' : readStoredTheme(),
  );
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : resolveEffectiveDark(readStoredTheme()),
  );

  useEffect(() => {
    const apply = () => {
      const dark = resolveEffectiveDark(preference);
      setIsDark(dark);
      document.documentElement.classList.toggle('dark', dark);
    };

    apply();

    try {
      window.localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // Ignore storage write errors.
    }

    if (preference !== 'system') return;

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => apply();
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, [preference]);

  const setPreference = (next: ThemePreference) => {
    setPreferenceState(next);
  };

  const toggleLightDark = () => {
    setPreferenceState((current) => {
      const effectiveDark = resolveEffectiveDark(current);
      return effectiveDark ? 'light' : 'dark';
    });
  };

  return { preference, isDark, setPreference, toggleLightDark };
}
