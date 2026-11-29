import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_SELECTION_SHORTCUTS,
  DEFAULT_SETTINGS_CATEGORY,
  DEFAULT_VISUAL_EFFECTS_SETTING,
  SETTINGS_STORAGE_KEY,
  useSettingsStore,
} from './settingsStore';
import { DEFAULT_PROVIDER } from '../providers';

describe('settingsStore', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      activeCategory: DEFAULT_SETTINGS_CATEGORY,
      visualEffects: DEFAULT_VISUAL_EFFECTS_SETTING,
      defaultProvider: DEFAULT_PROVIDER,
      selectionShortcuts: DEFAULT_SELECTION_SHORTCUTS,
    });
    localStorage.removeItem(SETTINGS_STORAGE_KEY);
  });

  it('defaults to launch-options on a fresh state', () => {
    expect(useSettingsStore.getState().activeCategory).toBe(
      DEFAULT_SETTINGS_CATEGORY,
    );
    expect(DEFAULT_SETTINGS_CATEGORY).toBe('launch-options');
  });

  it('setActiveCategory updates the active category', () => {
    useSettingsStore.getState().setActiveCategory('clone-roots');
    expect(useSettingsStore.getState().activeCategory).toBe('clone-roots');

    useSettingsStore.getState().setActiveCategory('launch-options');
    expect(useSettingsStore.getState().activeCategory).toBe('launch-options');
  });

  it('persists the active category to localStorage', () => {
    useSettingsStore.getState().setActiveCategory('clone-roots');
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? '{}');
    expect(parsed.state.activeCategory).toBe('clone-roots');
  });

  it('falls back to the default when a foreign value is rehydrated', async () => {
    // A typo, a value from a different build, or a category id this build has
    // since renamed: the rehydration hook checks membership in
    // `SETTINGS_CATEGORY_IDS`, so every id it does not know — a retired one
    // included — normalizes to the default and the right pane never lands on an
    // unknown category with a blank body.
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ state: { activeCategory: 'mystery' }, version: 0 }),
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().activeCategory).toBe(
      DEFAULT_SETTINGS_CATEGORY,
    );
  });

  it('preserves a valid persisted value across rehydration', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ state: { activeCategory: 'clone-roots' }, version: 0 }),
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().activeCategory).toBe('clone-roots');
  });

  it('preserves a persisted child category across rehydration', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ state: { activeCategory: 'erase-everything' }, version: 0 }),
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().activeCategory).toBe('erase-everything');
  });

  describe('visualEffects', () => {
    it('defaults to auto on a fresh state', () => {
      expect(useSettingsStore.getState().visualEffects).toBe(
        DEFAULT_VISUAL_EFFECTS_SETTING,
      );
      expect(DEFAULT_VISUAL_EFFECTS_SETTING).toBe('auto');
    });

    it('setVisualEffects updates and persists the setting', () => {
      useSettingsStore.getState().setVisualEffects('off');
      expect(useSettingsStore.getState().visualEffects).toBe('off');

      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      expect(raw).not.toBeNull();
      const parsed = JSON.parse(raw ?? '{}');
      expect(parsed.state.visualEffects).toBe('off');
    });

    it('falls back to auto when a foreign value is rehydrated', async () => {
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ state: { visualEffects: 'sparkles' }, version: 0 }),
      );
      await useSettingsStore.persist.rehydrate();
      expect(useSettingsStore.getState().visualEffects).toBe(
        DEFAULT_VISUAL_EFFECTS_SETTING,
      );
    });

    it('preserves a valid persisted value across rehydration', async () => {
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ state: { visualEffects: 'on' }, version: 0 }),
      );
      await useSettingsStore.persist.rehydrate();
      expect(useSettingsStore.getState().visualEffects).toBe('on');
    });
  });

  it('defaults to Claude as the default provider on a fresh state', () => {
    expect(useSettingsStore.getState().defaultProvider).toBe(DEFAULT_PROVIDER);
    expect(DEFAULT_PROVIDER).toBe('claude');
  });

  it('setDefaultProvider updates and persists the default provider', () => {
    useSettingsStore.getState().setDefaultProvider('codex');
    expect(useSettingsStore.getState().defaultProvider).toBe('codex');
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? '{}');
    expect(parsed.state.defaultProvider).toBe('codex');
  });

  it('falls back to Claude when a foreign default provider is rehydrated', async () => {
    // A stale/foreign provider token from a different build normalizes to the
    // default so the provider selector never seeds from an unknown value.
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ state: { defaultProvider: 'mystery' }, version: 0 }),
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().defaultProvider).toBe(DEFAULT_PROVIDER);
  });

  it('preserves a valid persisted default provider across rehydration', async () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ state: { defaultProvider: 'codex' }, version: 0 }),
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().defaultProvider).toBe('codex');
  });

  describe('selectionShortcuts', () => {
    it('defaults to off on a fresh state', () => {
      expect(useSettingsStore.getState().selectionShortcuts).toBe(false);
      expect(DEFAULT_SELECTION_SHORTCUTS).toBe(false);
    });

    it('setSelectionShortcuts updates and persists the switch', () => {
      useSettingsStore.getState().setSelectionShortcuts(true);
      expect(useSettingsStore.getState().selectionShortcuts).toBe(true);
      const parsed = JSON.parse(
        localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}',
      );
      expect(parsed.state.selectionShortcuts).toBe(true);
    });

    it('falls back to off when a non-boolean value is rehydrated', async () => {
      useSettingsStore.setState({ selectionShortcuts: true });
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ state: { selectionShortcuts: 'yes' }, version: 0 }),
      );
      await useSettingsStore.persist.rehydrate();
      expect(useSettingsStore.getState().selectionShortcuts).toBe(false);
    });
  });
});
