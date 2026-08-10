import { beforeEach, describe, expect, test } from 'vitest'
import { THEME_STORAGE_KEY, loadPreference, resolveTheme, savePreference } from './theme'

beforeEach(() => localStorage.clear())

describe('resolveTheme', () => {
  test('honours an explicit choice whatever the system says', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('light', false)).toBe('light')
    expect(resolveTheme('dark', true)).toBe('dark')
    expect(resolveTheme('dark', false)).toBe('dark')
  })

  test('follows the system when no choice has been made', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })
})

describe('stored preference', () => {
  test('defaults to following the system', () => {
    expect(loadPreference()).toBe('system')
  })

  test('remembers a choice', () => {
    savePreference('light')

    expect(loadPreference()).toBe('light')
  })

  test('going back to system clears the stored choice', () => {
    savePreference('dark')
    savePreference('system')

    expect(loadPreference()).toBe('system')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
  })

  test('falls back to system if the stored value is nonsense', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'chartreuse')

    expect(loadPreference()).toBe('system')
  })
})
