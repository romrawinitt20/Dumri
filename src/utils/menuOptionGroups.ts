import type { MenuItemOption, MenuItemOptionGroup } from '../types/database.types';

/**
 * Normalizes Supabase / cached option_groups rows on a MenuItem into a deterministic
 * list of option groups with valid selectable options.
 */
export function normalizeItemOptionGroups(rawGroups: any): MenuItemOptionGroup[] {
  if (!Array.isArray(rawGroups)) return [];

  const result: MenuItemOptionGroup[] = [];
  rawGroups.forEach((g: any, gIdx: number) => {
    if (!g || typeof g !== 'object') return;
    const rawOpts = Array.isArray(g.options) ? g.options : [];
    const options: MenuItemOption[] = rawOpts
      .filter((o: any) => o && typeof o.name === 'string' && o.name.trim().length > 0)
      .map((o: any, oIdx: number) => ({
        id: Number.isFinite(Number(o.id)) && Number(o.id) > 0 ? Number(o.id) : (gIdx + 1) * 1000 + oIdx + 1,
        name: String(o.name).trim(),
        extra_price: Number.isFinite(Number(o.extra_price)) ? Number(o.extra_price) : 0,
      }));

    if (options.length === 0) return;

    const isRequired = Boolean(g.is_required);
    const minSelectRaw = Number(g.min_select);
    const maxSelectRaw = Number(g.max_select);
    const minSelect = Number.isFinite(minSelectRaw) ? Math.max(0, Math.floor(minSelectRaw)) : isRequired ? 1 : 0;
    const maxSelect = Number.isFinite(maxSelectRaw) && maxSelectRaw > 0 ? Math.floor(maxSelectRaw) : isRequired ? 1 : 10;

    result.push({
      id: Number.isFinite(Number(g.id)) && Number(g.id) > 0 ? Number(g.id) : gIdx + 1,
      name: String(g.name || 'ตัวเลือกเสริม').trim(),
      is_required: isRequired || minSelect > 0,
      min_select: minSelect,
      max_select: Math.max(minSelect || 1, maxSelect),
      options,
    });
  });

  return result;
}

/**
 * Toggles an option inside a specific MenuItemOptionGroup respecting single-select
 * (`max_select === 1`), required, and multi-select (`max_select > 1`) rules.
 */
export function toggleOptionInGroup(
  selectedByGroup: Record<number, MenuItemOption[]>,
  group: MenuItemOptionGroup,
  option: MenuItemOption
): Record<number, MenuItemOption[]> {
  const current = selectedByGroup[group.id] || [];
  const exists = current.some((o) => o.id === option.id);

  if (group.max_select === 1) {
    if (exists) {
      if (group.is_required || group.min_select > 0) {
        return selectedByGroup;
      }
      return {
        ...selectedByGroup,
        [group.id]: [],
      };
    }
    return {
      ...selectedByGroup,
      [group.id]: [option],
    };
  }

  if (exists) {
    return {
      ...selectedByGroup,
      [group.id]: current.filter((o) => o.id !== option.id),
    };
  }

  if (group.max_select > 0 && current.length >= group.max_select) {
    return selectedByGroup;
  }

  return {
    ...selectedByGroup,
    [group.id]: [...current, option],
  };
}

/**
 * Validates that every required option group on the item satisfies its minimum selection count.
 */
export function validateRequiredOptionGroups(
  groups: MenuItemOptionGroup[],
  selectedByGroup: Record<number, MenuItemOption[]>
): { ok: boolean; missingGroupNames: string[] } {
  const missingGroupNames: string[] = [];

  for (const group of groups) {
    const requiredCount = group.is_required ? Math.max(1, group.min_select || 1) : group.min_select || 0;
    if (requiredCount > 0) {
      const selectedCount = (selectedByGroup[group.id] || []).length;
      if (selectedCount < requiredCount) {
        missingGroupNames.push(group.name);
      }
    }
  }

  return {
    ok: missingGroupNames.length === 0,
    missingGroupNames,
  };
}

/**
 * Flattens selected options in group order with clear `"Group: Option"` formatting for receipts & cart.
 */
export function flattenSelectedGroupOptions(
  groups: MenuItemOptionGroup[],
  selectedByGroup: Record<number, MenuItemOption[]>
): MenuItemOption[] {
  const result: MenuItemOption[] = [];

  for (const group of groups) {
    const selected = selectedByGroup[group.id] || [];
    for (const opt of selected) {
      const prefix = `${group.name}:`;
      const formattedName = opt.name.startsWith(prefix) ? opt.name : `${group.name}: ${opt.name}`;
      result.push({
        id: opt.id,
        name: formattedName,
        extra_price: Number(opt.extra_price || 0),
      });
    }
  }

  return result;
}
