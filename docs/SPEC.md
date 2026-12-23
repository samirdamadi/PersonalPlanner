# PersonalPlanner (زمان‌یار) — Technical Specification & Requirements

## 1. Product Goal
A mobile-first, 100% free, local-first Progressive Web App (PWA) for personal life & growth planning.
Core promise:
- Continuous progress on life/growth tracks over weekly and monthly scopes so nothing gets silently abandoned.
- Deadline-driven task planning integrated with ongoing tracks.
- 100% **deterministic** (zero AI) automatic time-blocking that respects category priority, guaranteed minimum category time budgets, item priority, cadence/continuity rules, and slot energy levels (`light`, `medium`, `deep`).
- Effortless **manual overrides** (move/resize/pin blocks) and **instant replanning** when a day gets disrupted.
- Fast **end-of-day check-in** (done/partial/skipped + actual minutes spent, higher or lower than planned) + **interactive carry-over prompts** asking the user whether to roll deficits/missed deadlines forward or drop them.
- Rich **custom-range analytics** highlighting actual vs planned, completed items, **over-invested** tracks, and **neglected** tracks.
- Zero server required: static hosting on **GitHub Pages**, durable local storage in **IndexedDB** (with `navigator.storage.persist()`), plus built-in **Private GitHub Gist Sync** (year-sharded logs) and one-tap **JSON Backup/Restore**.

## 2. Core Domain Entities (`src/types/domain.ts`)
- `DayOfWeek`: `'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri'` (Iranian week starts Saturday).
- `EnergyLevel`: `'light' | 'medium' | 'deep'`.
- `Category`:
  - `id`, `name`, `color`, `priority` (1 = highest), `minBudgetMode: 'percent' | 'minutes_week'`, `minBudgetValue`, `isOptional: boolean`.
- `TrackItem`:
  - `id`, `categoryId`, `name`, `priority` (1 = highest within category), `active: boolean`.
  - `targetScope: 'weekly' | 'monthly'`, `targetMinutes: number`.
  - `cadence`: `{ type: 'flexible' | 'times_per_week' | 'weekends_only' | 'specific_days' | 'fixed_slots'; timesPerWeek?: number; allowedDays?: DayOfWeek[]; fixedSlots?: Array<{ day: DayOfWeek; startMinute: number; durationMinutes: number }>; preferSpread: boolean }`.
  - `minSessionMinutes`, `maxSessionMinutes`, `energyRequired: EnergyLevel`, `isOptionalFiller?: boolean`.
- `DeadlineTask`:
  - `id`, `title`, `categoryId?`, `trackItemId?`, `dueDate` (`YYYY-MM-DD`), `estimatedMinutes`, `completedMinutes`, `priority: 1 | 2 | 3`, `energyRequired: EnergyLevel`, `minSessionMinutes`, `maxSessionMinutes`, `status: 'active' | 'completed' | 'dropped'`, `completedAt?`, `createdAt`.
- `TimeWindow`:
  - `id`, `startMinute`, `endMinute`, `energy: EnergyLevel`, `label?`.
  - Supports `0..1680` minutes (`00:00` to `28:00`) so post-midnight windows like Saturday 00:00–02:00 (`1440..1560`) belong intuitively to Saturday's timeline.
- `WeeklyAvailability`: `Record<DayOfWeek, TimeWindow[]>`.
- `DayOverride`: `{ date: string; mode: 'custom_windows' | 'unavailable'; windows: TimeWindow[]; note?: string }`.
- `ScheduledBlock`:
  - `id`, `date`, `startMinute`, `endMinute`, `sourceType: 'track' | 'deadline'`, `categoryId?`, `trackItemId?`, `deadlineTaskId?`, `title`, `energy`, `isPinned: boolean`, `status: 'planned' | 'done' | 'partial' | 'skipped'`, `reason: string`.
- `TimeLogEntry`:
  - `id`, `date`, `blockId?`, `sourceType: 'track' | 'deadline'`, `categoryId?`, `trackItemId?`, `deadlineTaskId?`, `title`, `plannedMinutes`, `actualMinutes`, `outcome: 'done' | 'partial' | 'skipped' | 'unplanned'`, `note?`, `createdAt`.
- `CarryoverItem`:
  - `id`, `targetType: 'track_period' | 'deadline' | 'missed_block'`, `refId`, `title`, `shortfallMinutes`, `originDateOrPeriod`, `status: 'pending' | 'carry_over' | 'drop'`, `carriedMinutes?`, `newDueDate?`, `createdAt`, `resolvedAt?`.

## 3. Deterministic Scheduler Rules (`src/engine/scheduler.ts`)
Pure deterministic function `generateSchedule(state, options)` -> `{ blocks, warnings, stats }`:
1. **Horizon:** Schedules from `startDate` for `horizonDays` (default 14 days). Never alters past dates or already-logged blocks; preserves all `isPinned: true` blocks in the horizon and carves free segments around them.
2. **Actual-Aware Remaining Need:**
   - Computes already-logged `actualMinutes` in the current Sat–Fri week and current calendar month from `TimeLogEntry[]`.
   - Adds any `status === 'carry_over'` `carriedMinutes` belonging to the active cycle.
   - Weekly tracks: `remaining = max(0, targetMinutes + carried - loggedThisWeek - pinnedThisWeek)`.
   - Monthly tracks: divides remaining monthly need evenly across remaining weeks in the month (`ceil(remainingMonth / remainingWeeks)`) to guarantee continuity.
3. **Energy Compatibility & Preference:**
   - `light` tasks can run in `light`, `medium`, or `deep`, **strongly preferring `light` slots first** so deep slots are protected.
   - `medium` tasks can run in `medium` or `deep`, preferring `medium` first.
   - `deep` tasks require `deep` slots (falls back to `medium` ONLY if zero `deep` capacity remains in the week and logs a warning).
4. **Deterministic Allocation Passes:**
   - **Pass 1:** Fixed recurring slots (`cadence.type === 'fixed_slots'`).
   - **Pass 2:** Active `DeadlineTask`s sorted by feasibility pressure -> earliest `dueDate` -> `priority` -> `id`. Emits warning if capacity before `dueDate` is insufficient.
   - **Pass 3:** **Category Minimum Budget Floors** (in category priority order). Ensures every category with a minimum floor gets at least its guaranteed weekly budget before higher-priority categories consume leftover time.
   - **Pass 4:** Remaining non-optional TrackItem targets, scored deterministically by `(categoryPriority, itemPriority, deficitRatio, daysSinceLastLog)`, respecting `allowedDays`, `weekends_only`, `timesPerWeek`, `preferSpread` (prefer days without this item already), and `[minSessionMinutes, maxSessionMinutes]`.
   - **Pass 5:** Optional / healthy leisure fillers (`isOptionalFiller` or `category.isOptional`) gently fill remaining free segments (if `fillOptionalTime` setting is enabled).
5. **Tie-Breaking & Determinism:** Zero randomness; every sort has an explicit deterministic ID tie-breaker.

## 4. End-of-Day Check-In & Interactive Carry-Over
- User reviews blocks for today (or any selected date), marking each `done`, `partial`, or `skipped` and entering `actualMinutes` (can exceed or fall short of `plannedMinutes`).
- User can also log unplanned activities (`+ ثبت فعالیت خارج از برنامه`).
- If a block is skipped/partial OR a deadline passes due date OR a week closes with unmet target on a non-optional track:
  - System creates a `pending` `CarryoverItem` and asks the user directly: **«منتقل به آینده بشه یا رها بشه؟»** (with editable minutes / new due date for deadlines).
- On submitting check-in (or answering a carryover prompt), deterministic replanning immediately updates remaining days in the horizon.

## 5. Analytics & Reports (`src/engine/analytics.ts`)
Given `[fromDate, toDate]`:
- Total actual vs planned minutes, adherence %, completed deadlines count, continuity score.
- **Over-invested items:** Actual minutes > 120% of pro-rated target (or > 30m surplus when target is small).
- **Neglected items:** Non-optional active items with 0m logged or < 60% of pro-rated target, plus days since last log.
- **Category budget compliance:** Actual % & minutes vs guaranteed minimum budget floor.
- **Daily series:** Daily planned vs actual minutes across the range for chart visualization.
- **Completed deadlines list** within the range.

## 6. Storage, GitHub Gist Sync & Deployment
- **IndexedDB (`zaman-yar-db`):** Stores full state + year-partitioned historical logs (`logs_YYYY`), requesting `navigator.storage.persist()`.
- **Private GitHub Gist Sync (`src/storage/gistSync.ts`):**
  - Uses GitHub REST API (`https://api.github.com/gists`) with user's Personal Access Token (`gist` scope).
  - Shards data into `planner-config.json`, `planner-schedule.json`, and `planner-logs-YYYY.json` inside a single secret Gist.
  - Supports Push, Pull, Auto-sync on save, conflict check via `updatedAt`, and JSON export/import fallback.
- **PWA + GitHub Pages:**
  - `vite-plugin-pwa` for full offline caching & Android Chrome "Install App" standalone experience.
  - `.github/workflows/deploy.yml` for automatic build & deploy to GitHub Pages on push to `main`.
