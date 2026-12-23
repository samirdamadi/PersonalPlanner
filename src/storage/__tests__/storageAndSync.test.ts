import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultState } from '../../data/defaultSeed';
import type { PlannerState, TimeLogEntry } from '../../types/domain';
import {
  clearPlannerDatabase,
  exportStateToJson,
  importStateFromJson,
  loadPlannerState,
  queryLogsByDateRange,
  requestPersistentStorage,
  savePlannerState
} from '../db';
import {
  buildGistFiles,
  checkGistMetadata,
  parseGistFiles,
  pullStateFromGist,
  pushStateToGist
} from '../gistSync';

function createSampleStateWithMultiYearLogs(): PlannerState {
  const state = createDefaultState('2026-05-10');
  state.settings.gistSync = {
    token: 'ghp_secret_token_123',
    gistId: 'gist_existing_99',
    autoSync: true,
    lastSyncedAt: '2026-05-09T20:00:00.000Z'
  };

  state.scheduledBlocks = [
    {
      id: 'blk_1',
      date: '2026-05-10',
      startMinute: 1200,
      endMinute: 1290,
      sourceType: 'track',
      categoryId: 'cat_essentials',
      trackItemId: 'trk_ai',
      title: 'مطالعه AI',
      energy: 'medium',
      isPinned: false,
      status: 'planned',
      reason: 'برنامه هفتگی'
    }
  ];

  const logs: TimeLogEntry[] = [
    {
      id: 'log_2026_b',
      date: '2026-05-10',
      blockId: 'blk_1',
      sourceType: 'track',
      categoryId: 'cat_essentials',
      trackItemId: 'trk_ai',
      title: 'مطالعه AI',
      plannedMinutes: 90,
      actualMinutes: 75,
      outcome: 'partial',
      createdAt: '2026-05-10T22:00:00.000Z'
    },
    {
      id: 'log_2024_a',
      date: '2024-11-03',
      sourceType: 'track',
      categoryId: 'cat_constructive',
      trackItemId: 'trk_poetry',
      title: 'شعر کلاسیک',
      plannedMinutes: 45,
      actualMinutes: 45,
      outcome: 'done',
      createdAt: '2024-11-03T19:00:00.000Z'
    },
    {
      id: 'log_2025_a',
      date: '2025-07-15',
      sourceType: 'track',
      categoryId: 'cat_essentials',
      trackItemId: 'trk_vibecode',
      title: 'وایب‌کد',
      plannedMinutes: 60,
      actualMinutes: 90,
      outcome: 'done',
      createdAt: '2025-07-15T20:00:00.000Z'
    },
    {
      id: 'log_2026_a',
      date: '2026-05-10',
      sourceType: 'track',
      categoryId: 'cat_healthy',
      trackItemId: 'trk_music',
      title: 'موسیقی',
      plannedMinutes: 0,
      actualMinutes: 30,
      outcome: 'unplanned',
      createdAt: '2026-05-10T18:00:00.000Z'
    }
  ];

  state.timeLogs = logs;
  return state;
}

describe('IndexedDB storage (src/storage/db.ts)', () => {
  beforeEach(async () => {
    await clearPlannerDatabase();
  });

  it('saves and loads multi-year state with sorted logs and without internal year field', async () => {
    const state = createSampleStateWithMultiYearLogs();
    await savePlannerState(state);

    const loaded = await loadPlannerState();
    expect(loaded).not.toBeNull();
    expect(loaded?.timeLogs.map((l) => l.id)).toEqual([
      'log_2024_a',
      'log_2025_a',
      'log_2026_a',
      'log_2026_b'
    ]);
    expect(loaded?.timeLogs[0]).not.toHaveProperty('year');
    expect(loaded?.scheduledBlocks).toHaveLength(1);
    expect(loaded?.settings.gistSync.token).toBe('ghp_secret_token_123');

    // Re-save with one log deleted -> must stay synchronized cleanly
    const updated: PlannerState = {
      ...state,
      timeLogs: state.timeLogs.filter((l) => l.id !== 'log_2025_a')
    };
    await savePlannerState(updated);

    const reloaded = await loadPlannerState();
    expect(reloaded?.timeLogs.map((l) => l.id)).toEqual([
      'log_2024_a',
      'log_2026_a',
      'log_2026_b'
    ]);
  });

  it('queries logs inclusively by date range using IDBKeyRange index', async () => {
    const state = createSampleStateWithMultiYearLogs();
    await savePlannerState(state);

    const range = await queryLogsByDateRange('2025-07-15', '2026-05-10');
    expect(range.map((l) => l.id)).toEqual(['log_2025_a', 'log_2026_a', 'log_2026_b']);
    expect(range[0]).not.toHaveProperty('year');

    const empty = await queryLogsByDateRange('2026-06-01', '2026-05-01');
    expect(empty).toEqual([]);
  });

  it('clears the database completely', async () => {
    await savePlannerState(createSampleStateWithMultiYearLogs());
    await clearPlannerDatabase();
    expect(await loadPlannerState()).toBeNull();
  });

  it('falls back to localStorage cleanly when indexedDB is unavailable', async () => {
    const originalIndexedDb = globalThis.indexedDB;
    const memoryStorage = new Map<string, string>();
    const originalLocalStorage = globalThis.localStorage;

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: undefined
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => memoryStorage.get(key) ?? null,
        setItem: (key: string, val: string) => {
          memoryStorage.set(key, val);
        },
        removeItem: (key: string) => {
          memoryStorage.delete(key);
        }
      }
    });

    try {
      const state = createSampleStateWithMultiYearLogs();
      await savePlannerState(state);
      const loaded = await loadPlannerState();
      expect(loaded?.timeLogs).toHaveLength(4);
      const queried = await queryLogsByDateRange('2024-01-01', '2025-12-31');
      expect(queried.map((l) => l.id)).toEqual(['log_2024_a', 'log_2025_a']);
      await clearPlannerDatabase();
      expect(await loadPlannerState()).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: originalIndexedDb
      });
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: originalLocalStorage
      });
    }
  });

  it('strips token in exportStateToJson by default and validates importStateFromJson', () => {
    const state = createSampleStateWithMultiYearLogs();

    const jsonWithoutToken = exportStateToJson(state);
    expect(jsonWithoutToken).not.toContain('ghp_secret_token_123');
    // Original state must not be mutated
    expect(state.settings.gistSync.token).toBe('ghp_secret_token_123');

    const jsonWithToken = exportStateToJson(state, { includeToken: true });
    expect(JSON.parse(jsonWithToken).settings.gistSync.token).toBe('ghp_secret_token_123');

    const restored = importStateFromJson(jsonWithoutToken, 'ghp_preserved_local');
    expect(restored.settings.gistSync.token).toBe('ghp_preserved_local');
    expect(restored.timeLogs).toHaveLength(4);

    // Optional fields missing -> defaults populated
    const minimalJson = JSON.stringify({
      categories: state.categories,
      trackItems: state.trackItems,
      weeklyAvailability: state.weeklyAvailability
    });
    const minimalRestored = importStateFromJson(minimalJson, 'ghp_keep');
    expect(minimalRestored.deadlineTasks).toEqual([]);
    expect(minimalRestored.dayOverrides).toEqual({});
    expect(minimalRestored.carryoverItems).toEqual([]);
    expect(minimalRestored.lastWarnings).toEqual([]);
    expect(minimalRestored.settings.gistSync.token).toBe('ghp_keep');
    expect(minimalRestored.settings.horizonDays).toBe(14);

    // Invalid JSON / schema -> Persian error
    expect(() => importStateFromJson('{bad json')).toThrow(/JSON/);
    expect(() => importStateFromJson(JSON.stringify({ categories: [] }))).toThrow(/ساختار/);
    expect(() =>
      importStateFromJson(
        JSON.stringify({ categories: [], trackItems: [], weeklyAvailability: [] })
      )
    ).toThrow(/weeklyAvailability/);
  });

  it('handles requestPersistentStorage safely when navigator.storage is absent', async () => {
    const info = await requestPersistentStorage();
    expect(typeof info.persisted).toBe('boolean');
  });
});

describe('GitHub Gist year-sharded sync (src/storage/gistSync.ts)', () => {
  it('builds year-sharded files and always strips the GitHub token', () => {
    const state = createSampleStateWithMultiYearLogs();
    const files = buildGistFiles(state);

    expect(Object.keys(files).sort()).toEqual([
      'planner-config.json',
      'planner-logs-2024.json',
      'planner-logs-2025.json',
      'planner-logs-2026.json',
      'planner-schedule.json'
    ]);

    expect(files['planner-config.json'].content).not.toContain('ghp_secret_token_123');
    const config = JSON.parse(files['planner-config.json'].content) as Record<string, unknown>;
    expect(config).not.toHaveProperty('timeLogs');
    expect(config).not.toHaveProperty('scheduledBlocks');

    const logs2026 = JSON.parse(files['planner-logs-2026.json'].content) as {
      year: string;
      logs: TimeLogEntry[];
    };
    expect(logs2026.year).toBe('2026');
    expect(logs2026.logs.map((l) => l.id)).toEqual(['log_2026_a', 'log_2026_b']);

    // State was not mutated
    expect(state.settings.gistSync.token).toBe('ghp_secret_token_123');
  });

  it('parses multi-year gist files back into a full PlannerState with restored token and gistId', () => {
    const state = createSampleStateWithMultiYearLogs();
    const files = buildGistFiles(state);

    const parsed = parseGistFiles(files, 'ghp_restored_tok', 'gist_target_42');
    expect(parsed.settings.gistSync.token).toBe('ghp_restored_tok');
    expect(parsed.settings.gistSync.gistId).toBe('gist_target_42');
    expect(parsed.scheduledBlocks).toEqual(state.scheduledBlocks);
    expect(parsed.timeLogs.map((l) => l.id)).toEqual([
      'log_2024_a',
      'log_2025_a',
      'log_2026_a',
      'log_2026_b'
    ]);
  });

  it('pushStateToGist performs POST for new gist (public: false) and PATCH for existing gist', async () => {
    const state = createSampleStateWithMultiYearLogs();
    state.settings.gistSync.gistId = '';

    const mockFetchPost = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'new_gist_123',
          html_url: 'https://gist.github.com/user/new_gist_123',
          updated_at: '2026-05-10T23:00:00Z'
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const createRes = await pushStateToGist(state, { fetchFn: mockFetchPost });
    expect(createRes).toEqual({
      gistId: 'new_gist_123',
      syncedAt: '2026-05-10T23:00:00Z',
      htmlUrl: 'https://gist.github.com/user/new_gist_123',
      filesCount: 5,
      totalLogsCount: 4
    });

    const [postUrl, postInit] = mockFetchPost.mock.calls[0];
    expect(postUrl).toBe('https://api.github.com/gists');
    expect(postInit?.method).toBe('POST');
    const postBody = JSON.parse(String(postInit?.body)) as { public: boolean; description: string };
    expect(postBody.public).toBe(false);
    expect(postBody.description).toBe('ZamanYar PersonalPlanner Backup');
    expect(String(postInit?.body)).not.toContain('ghp_secret_token_123');

    // Existing gist -> PATCH
    state.settings.gistSync.gistId = 'gist_existing_99';
    const mockFetchPatch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'gist_existing_99',
          html_url: 'https://gist.github.com/user/gist_existing_99',
          updated_at: '2026-05-11T00:00:00Z'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const patchRes = await pushStateToGist(state, { fetchFn: mockFetchPatch });
    expect(patchRes.gistId).toBe('gist_existing_99');
    const [patchUrl, patchInit] = mockFetchPatch.mock.calls[0];
    expect(patchUrl).toBe('https://api.github.com/gists/gist_existing_99');
    expect(patchInit?.method).toBe('PATCH');
  });

  it('pushStateToGist throws clear Persian errors on missing token, HTTP 401/403/404, and network errors', async () => {
    const state = createSampleStateWithMultiYearLogs();
    state.settings.gistSync.token = '   ';
    await expect(pushStateToGist(state)).rejects.toThrow(/توکن/);

    state.settings.gistSync.token = 'ghp_bad';
    for (const status of [401, 403, 404]) {
      const mockFetchErr = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ message: 'err' }), { status })
      );
      await expect(pushStateToGist(state, { fetchFn: mockFetchErr })).rejects.toThrow(
        new RegExp(String(status))
      );
    }

    const mockFetchNetErr = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(pushStateToGist(state, { fetchFn: mockFetchNetErr })).rejects.toThrow(/شبکه/);
  });

  it('pullStateFromGist fetches truncated raw_url files and reconstructs multi-year logs', async () => {
    const state = createSampleStateWithMultiYearLogs();
    const files = buildGistFiles(state);

    const raw2026Content = files['planner-logs-2026.json'].content;
    const apiPayload = {
      id: 'gist_existing_99',
      html_url: 'https://gist.github.com/user/gist_existing_99',
      updated_at: '2026-05-11T08:00:00Z',
      files: {
        'planner-config.json': { content: files['planner-config.json'].content, truncated: false },
        'planner-schedule.json': { content: files['planner-schedule.json'].content, truncated: false },
        'planner-logs-2024.json': { content: files['planner-logs-2024.json'].content, truncated: false },
        'planner-logs-2025.json': { content: files['planner-logs-2025.json'].content, truncated: false },
        'planner-logs-2026.json': {
          content: '{"truncated":true',
          truncated: true,
          raw_url: 'https://gist.githubusercontent.com/user/gist_existing_99/raw/planner-logs-2026.json'
        }
      }
    };

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/gists/')) {
        return new Response(JSON.stringify(apiPayload), { status: 200 });
      }
      if (url.includes('planner-logs-2026.json')) {
        return new Response(raw2026Content, { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    const result = await pullStateFromGist(
      { token: 'ghp_pull_tok', gistId: 'gist_existing_99' },
      { fetchFn: mockFetch }
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result.remoteUpdatedAt).toBe('2026-05-11T08:00:00Z');
    expect(result.state.settings.gistSync.token).toBe('ghp_pull_tok');
    expect(result.state.settings.gistSync.gistId).toBe('gist_existing_99');
    expect(result.state.timeLogs.map((l) => l.id)).toEqual([
      'log_2024_a',
      'log_2025_a',
      'log_2026_a',
      'log_2026_b'
    ]);
  });

  it('checkGistMetadata returns updated timestamp, url, and sorted filenames', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          updated_at: '2026-05-12T12:30:00Z',
          html_url: 'https://gist.github.com/user/abc',
          files: {
            'planner-schedule.json': {},
            'planner-logs-2026.json': {},
            'planner-config.json': {}
          }
        }),
        { status: 200 }
      )
    );

    const meta = await checkGistMetadata(
      { token: 'ghp_tok', gistId: 'abc' },
      { fetchFn: mockFetch }
    );
    expect(meta).toEqual({
      remoteUpdatedAt: '2026-05-12T12:30:00Z',
      htmlUrl: 'https://gist.github.com/user/abc',
      fileNames: ['planner-config.json', 'planner-logs-2026.json', 'planner-schedule.json']
    });
  });
});
