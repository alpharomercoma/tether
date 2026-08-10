/**
 * Light and dark.
 *
 * The preference has three states — light, dark, or follow the system — but the page
 * is only ever stamped with a concrete one. Resolving `system` here rather than in CSS
 * means the stylesheet needs a single light palette instead of one for the attribute
 * and a duplicate inside a media query.
 */
import { useCallback, useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'
export type ThemePreference = Theme | 'system'

export const THEME_STORAGE_KEY = 'tether:theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

/** The theme to actually paint, given a preference and what the system prefers. */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): Theme {
  if (preference !== 'system') return preference
  return systemPrefersDark ? 'dark' : 'light'
}

/** Reads the saved preference. Anything unrecognised is treated as "follow the system". */
export function loadPreference(): ThemePreference {
  const stored = localStorage.getItem(THEME_STORAGE_KEY)
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/** Saves a preference. Choosing "system" removes the override rather than storing it. */
export function savePreference(preference: ThemePreference): void {
  if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
  else localStorage.setItem(THEME_STORAGE_KEY, preference)
}

/**
 * Paints the theme.
 *
 * `color-scheme` matters as much as the palette: without it the browser keeps drawing
 * scrollbars, form controls and the address bar for the wrong theme.
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme

  // Keeps the phone's status bar and the PWA chrome in step with the page.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#0a0c10' : '#f7f9fc')
}

export interface ThemeControl {
  /** What the user asked for, including "system". */
  preference: ThemePreference
  /** What is actually being painted. */
  theme: Theme
  choose(preference: ThemePreference): void
}

export function useTheme(): ThemeControl {
  const [preference, setPreference] = useState<ThemePreference>(loadPreference)
  const [systemPrefersDark, setSystemPrefersDark] = useState(
    () => window.matchMedia(DARK_QUERY).matches,
  )

  // Following the system means following it as it changes, not only at load.
  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY)
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const theme = resolveTheme(preference, systemPrefersDark)
  useEffect(() => applyTheme(theme), [theme])

  const choose = useCallback((next: ThemePreference) => {
    savePreference(next)
    setPreference(next)
  }, [])

  return { preference, theme, choose }
}
