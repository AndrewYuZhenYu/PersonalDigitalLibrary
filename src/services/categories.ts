import type { Book, Category } from '../models/types';

const compare = (a: Category, b: Category) =>
  a.order - b.order ||
  a.name.localeCompare(b.name, 'zh-CN-u-co-pinyin') ||
  a.id.localeCompare(b.id);

export function categoryIndex(categories: Category[], books: Book[] = []) {
  const byId = new Map(categories.filter((c) => !c.deletedAt).map((c) => [c.id, c]));
  const children = new Map<string | null, Category[]>();
  const issues: string[] = [];
  for (const category of byId.values()) {
    if (!category.name.trim()) issues.push(`分类 ${category.id} 名称为空`);
    if (category.parentId && !byId.has(category.parentId)) {
      issues.push(`分类「${category.name}」的父分类不存在`);
      continue;
    }
    const siblings = children.get(category.parentId) || [];
    siblings.push(category);
    children.set(category.parentId, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort(compare);
    const names = new Set<string>();
    for (const sibling of siblings) {
      const name = sibling.name.trim();
      if (names.has(name)) issues.push(`同级分类「${name}」重复`);
      names.add(name);
    }
  }
  const ancestorCache = new Map<string, Category[]>();
  function ancestors(id: string): Category[] {
    if (ancestorCache.has(id)) return ancestorCache.get(id)!;
    const result: Category[] = [];
    const seen = new Set<string>();
    let current = byId.get(id);
    while (current) {
      if (seen.has(current.id)) {
        issues.push(`分类「${current.name}」存在循环`);
        return [];
      }
      seen.add(current.id);
      result.unshift(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    ancestorCache.set(id, result);
    return result;
  }
  for (const id of byId.keys()) ancestors(id);
  function descendants(id: string): string[] {
    if (!byId.has(id)) return [];
    const result: string[] = [];
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      result.push(current);
      for (const child of children.get(current) || []) pending.push(child.id);
    }
    return result;
  }
  const countSets = new Map<string, Set<string>>();
  for (const book of books) {
    if (book.deletedAt) continue;
    for (const id of new Set(book.categoryIds))
      for (const category of ancestors(id)) {
        const set = countSets.get(category.id) || new Set<string>();
        set.add(book.id);
        countSets.set(category.id, set);
      }
  }
  return {
    byId,
    children,
    issues: [...new Set(issues)],
    ancestors,
    descendants,
    path: (id: string) =>
      ancestors(id)
        .map((c) => c.name)
        .join(' / '),
    root: (id: string) => ancestors(id)[0],
    count: (id: string) => countSets.get(id)?.size || 0,
  };
}

export function validateBookCategories(
  book: Pick<Book, 'categoryIds' | 'primaryCategoryId'>,
  categories: Category[],
) {
  const index = categoryIndex(categories);
  const ids = [...new Set(book.categoryIds)];
  for (const id of ids)
    if (!index.byId.has(id)) throw new Error(`书籍引用了不存在或已删除的分类 ${id}`);
  if (book.primaryCategoryId && !ids.includes(book.primaryCategoryId))
    throw new Error('主分类必须属于书籍分类');
  return {
    categoryIds: ids,
    primaryCategoryId: book.primaryCategoryId || (ids.length === 1 ? ids[0] : undefined),
  };
}
