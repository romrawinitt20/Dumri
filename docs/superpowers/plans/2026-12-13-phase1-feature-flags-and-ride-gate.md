# Phase 1: Regional System Feature Flags, Play Store Passenger Ride Gate & DUMRI BACK Toggles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable safe Google Play Store submission (Dec 2026) by creating database-backed regional Feature Flags (`system_feature_flags` + `system_feature_flag_audit_logs`), hiding passenger Ride (`เรียกวิน` / `เรียกรถยนต์`) across customer UI and `/ride` route until DLT authorization, keeping Express parcel delivery (`ส่งพัสดุ`) 100% functional, and giving Super Admin regional toggles in `DUMRI BACK`.

**Architecture:** Use Supabase PostgreSQL 17 tables (`system_feature_flags` + append-only `system_feature_flag_audit_logs`) paired with a pure Node-testable TypeScript evaluator (`src/utils/featureFlagEvaluator.ts`), an AsyncStorage-cached Supabase service (`src/services/featureFlagService.ts`), React hook (`src/hooks/useFeatureFlag.ts`), and `SystemFeatureFlagsModal` inside `DUMRI BACK` reusing `GeoScopeSelectDropdown` (Rule #53).

**Tech Stack:** Expo SDK 58 / React Native / TypeScript, Supabase PostgreSQL 17, `thaiGeography.ts` province/district taxonomy.

**Spec:** [06-community-services-and-sos-50-questions-blueprint.md](../../../founder-mindset/06-community-services-and-sos-50-questions-blueprint.md) (Phase 1 of Option 1).

## Global Constraints
- **Fail-closed defaults:** All 4 flags (`RIDE_SERVICE_ENABLED`, `COMMUNITY_SERVICE_ENABLED`, `SOS_ACCIDENT_MODULE`, `SOS_CRIME_POLICE`) MUST default to `is_enabled: false` in both DB seed and client defaults so hidden features NEVER flash visible on cold start or offline.
- **Protect Express (`ส่งพัสดุ`):** `/ride?service=parcel` shares `app/ride.tsx`; gating MUST apply ONLY when `!isParcel && !rideEnabled`. Express parcel delivery MUST stay 100% visible and functional.
- **Rule #53 (Strict Dropdowns):** Regional province and district pickers in `SystemFeatureFlagsModal` MUST reuse `ProvinceMultiSelectDropdown` and `DistrictMultiSelectDropdown` (or vertical searchable dropdowns) — NEVER flat horizontal chip grids.
- **Zero `"บทบาท"` jargon:** Zero occurrences of `"บทบาท"` in any new or edited user-facing Thai copy.
- **Super Admin Security:** Write access to `system_feature_flags` and all access to `system_feature_flag_audit_logs` MUST be enforced via `public.fn_is_admin()` in RLS and checked client-side (`adminAccess?.sub_role === 'super_admin'`).

## Review Focus
1. Opening `/ride?service=parcel` (`Express`) when `RIDE_SERVICE_ENABLED = false` MUST render normal parcel booking and allow submission.
2. Direct deep-linking to `/ride` or `/ride?vehicle=bike|car` when `RIDE_SERVICE_ENABLED = false` MUST render the polite DLT pending gate and block `handleMainActionPress`.
3. Cold start before Supabase fetch completes and corrupted AsyncStorage cache MUST evaluate all 4 flags as `false` (fail closed).
4. Regional matching MUST normalize legacy district codes (`4119 -> 4109` Si That, `4610 -> 4611` Tha Khantho) and match province-level unlocks like Maha Sarakham (`44`, including `4401`) without unlocking Bangkok (`10`).
5. Regional enabled flag with empty `allowed_provinces` and `allowed_districts` MUST evaluate to `false` (never leak global access when arrays are empty).

---

## File Map
- Create: `supabase/migrations/20261213093000_system_feature_flags.sql`
- Create: `src/utils/featureFlagEvaluator.ts`
- Create: `src/services/featureFlagService.ts`
- Create: `src/hooks/useFeatureFlag.ts`
- Create: `src/components/SystemFeatureFlagsModal.tsx`
- Modify: `app/(admin)/settings.tsx`
- Modify: `app/(customer)/index.tsx`
- Modify: `app/(customer)/support.tsx`
- Modify: `app/(customer)/orders.tsx`
- Modify: `app/ride.tsx`
- Test: `C:\Users\Lenovo ThinkPad X13\.gemini\antigravity\brain\ad78e5c4-c064-4ac0-b3f7-c832bb799883\scratch\verify-phase1-feature-flags.mjs`

---

### Task 1: Supabase Migration (`system_feature_flags` & `system_feature_flag_audit_logs`)
- [ ] Write idempotent migration SQL creating both tables, RLS policies (`fn_is_admin()`), grants, and seeding all 4 flags with `is_enabled = FALSE`.
- [ ] Apply migration live on Supabase (`yenzejmpdxbocgqpvogu`) and verify rows + RLS via `execute_sql`.

### Task 2: TDD Verification Script First (`RED`)
- [ ] Write `verify-phase1-feature-flags.mjs` covering pure evaluator behavior, SQL assertions, customer Ride/Express gating, `app/ride.tsx` gate, and `SystemFeatureFlagsModal` + Rule #53 + zero `"บทบาท"` jargon.
- [ ] Run once before implementation and confirm expected RED failure.

### Task 3: Pure Evaluator, FeatureFlagService & `useFeatureFlag` Hook
- [ ] Implement `src/utils/featureFlagEvaluator.ts` (zero RN/Expo imports for direct Node.js testability).
- [ ] Implement `src/services/featureFlagService.ts` wrapping `thaiGeography.ts`, `supabase`, `AsyncStorage`, and Super Admin `updateFlag` + audit log insert.
- [ ] Implement `src/hooks/useFeatureFlag.ts`.

### Task 4: Super Admin Control Panel (`SystemFeatureFlagsModal` & `app/(admin)/settings.tsx`)
- [ ] Implement `src/components/SystemFeatureFlagsModal.tsx` with `Switch`, `Global/Regional` selector, `ProvinceMultiSelectDropdown`, `DistrictMultiSelectDropdown` (via searchable province-selector dropdown so e.g. `4109` & `4611` can be toggled cleanly without opening whole `41`/`46`), pilot preset button (`ศรีธาตุ • ท่าคันโท • มหาสารคาม`), reason input, and recent audit logs.
- [ ] Wire `เปิด-ปิดฟีเจอร์` tile and modal in `app/(admin)/settings.tsx`.

### Task 5: Customer Ride Gating Across Screens (Protecting Express)
- [ ] Update `app/(customer)/index.tsx`, `app/(customer)/support.tsx`, `app/(customer)/orders.tsx`, and `app/ride.tsx`.

### Task 6: Verification, Decision Log & Clean Git Push
- [ ] Run `verify-phase1-feature-flags.mjs`, `npx tsc --noEmit`, and all existing regression suites cleanly.
- [ ] Log Round 105 locally in `founder-mindset/02-conversation-and-decision-log.md`.
- [ ] Commit & push ONLY the 11 clean Phase 1 files to `feature/mobile-app-expo` & `main`.
