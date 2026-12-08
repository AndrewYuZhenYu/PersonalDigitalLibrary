<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import type { Category } from '../models/types';
import { entity } from '../utils/core';
import {
  saveCategory,
  removeCategory,
  installStandardCategories,
  batchClassify,
} from '../services/library';
import Modal from '../components/common/Modal.vue';
import Icon from '../components/common/Icon.vue';
import EmptyState from '../components/common/EmptyState.vue';
const store = useLibrary(),
  ui = useUI();
const query = ref(''),
  editing = ref<Category>(),
  remove = ref<Category>(),
  target = ref(''),
  merging = ref(false),
  expanded = ref(new Set<string>()),
  dragged = ref('');
const categories = computed(() => store.categories.filter((c) => !c.deletedAt));
const tree = computed(() => store.categoryTree);
const editingSubtree = computed(
  () => new Set(editing.value ? tree.value.descendants(editing.value.id) : []),
);
const removingSubtree = computed(
  () => new Set(remove.value ? tree.value.descendants(remove.value.id) : []),
);
const repairable = computed(() =>
  store.books.filter(
    (b) =>
      !b.deletedAt &&
      !b.primaryCategoryId &&
      b.categoryIds.length === 1 &&
      tree.value.byId.has(b.categoryIds[0]),
  ),
);
const ambiguous = computed(
  () =>
    store.books.filter((b) => !b.deletedAt && !b.primaryCategoryId && b.categoryIds.length > 1)
      .length,
);
const rows = computed(() => {
  const out: Array<{ item: Category; depth: number }> = [];
  const visible = new Set<string>();
  if (query.value.trim())
    for (const category of categories.value)
      if (
        tree.value
          .path(category.id)
          .toLocaleLowerCase()
          .includes(query.value.trim().toLocaleLowerCase())
      )
        for (const ancestor of tree.value.ancestors(category.id)) visible.add(ancestor.id);
  function walk(parentId: string | null, depth: number) {
    for (const item of tree.value.children.get(parentId) || []) {
      if (query.value && !visible.has(item.id)) continue;
      out.push({ item, depth });
      if (expanded.value.has(item.id) || query.value) walk(item.id, depth + 1);
    }
  }
  walk(null, 0);
  return out;
});
function edit(parentId: string | null = null) {
  editing.value = {
    ...entity(),
    name: '',
    parentId,
    color: '#587a8b',
    icon: 'Folder',
    order: categories.value.length,
  };
}
function toggle(id: string) {
  const s = new Set(expanded.value);
  s.has(id) ? s.delete(id) : s.add(id);
  expanded.value = s;
}
async function commit() {
  if (editing.value) {
    await saveCategory({ ...editing.value });
    editing.value = undefined;
    ui.notify('分类已保存');
  }
}
async function deleteCategory() {
  if (remove.value) {
    await removeCategory(remove.value.id, target.value || null, merging.value);
    remove.value = undefined;
    ui.notify('分类已整理，书籍仍保留在馆藏中');
  }
}
async function dropped(id: string) {
  const c = categories.value.find((c) => c.id === dragged.value);
  if (c && id !== c.id) {
    await saveCategory({ ...c, parentId: id || null });
    expanded.value.add(id);
    ui.notify('分类层级已调整');
  }
  dragged.value = '';
}
async function reorder(item: Category, delta: number) {
  const siblings = categories.value
    .filter((c) => c.parentId === item.parentId)
    .sort((a, b) => a.order - b.order);
  const index = siblings.findIndex((c) => c.id === item.id),
    other = siblings[index + delta];
  if (!other) return;
  for (let i = 0; i < siblings.length; i++) siblings[i] = { ...siblings[i], order: i };
  const a = siblings[index],
    b = siblings[index + delta];
  await saveCategory({ ...a, order: index + delta });
  await saveCategory({ ...b, order: index });
}
async function template() {
  const added = await installStandardCategories();
  ui.notify(added ? `已补充 ${added} 个标准分类` : '标准分类已齐全');
}
async function repairPrimary() {
  if (!repairable.value.length) return;
  if (
    !(await ui.confirm(
      '修复主分类',
      `将为 ${repairable.value.length} 本只有一个分类的书籍设置主分类；${ambiguous.value} 本多分类书籍需人工确认。`,
    ))
  )
    return;
  const result = await batchClassify(
    repairable.value.map((b) => b.id),
    'repair',
  );
  ui.notify(`已修复 ${result.updated} 本书的主分类`);
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">KNOWLEDGE STRUCTURE</div>
      <h1>知识分类</h1>
      <p>以层级建立秩序，以标签连接不同领域。</p>
    </div>
    <div class="button-row">
      <button class="button" @click="ui.run(template)">补充标准分类体系</button
      ><button v-if="repairable.length" class="button" @click="ui.run(repairPrimary)">
        修复 {{ repairable.length }} 本缺失主分类</button
      ><button class="button primary" @click="edit()"><Icon name="Plus" />新建分类</button>
    </div>
  </div>
  <div class="panel">
    <div class="section-heading">
      <div class="inline-search">
        <Icon name="Search" :size="16" /><input
          v-model="query"
          placeholder="搜索分类"
          aria-label="分类树搜索"
        />
      </div>
      <span class="muted small">拖到分类上可设为子分类 · {{ categories.length }} 个分类</span>
      <button class="text-button" @click="expanded = new Set(categories.map((c) => c.id))">
        全部展开
      </button>
      <button class="text-button" @click="expanded = new Set()">全部折叠</button>
    </div>
    <div class="root-drop" @dragover.prevent @drop.prevent="ui.run(() => dropped(''))">
      拖到这里移动为顶级分类
    </div>
    <EmptyState
      v-if="!categories.length"
      icon="Folder"
      title="从知识的脉络开始"
      description="建立你熟悉的学科体系，也可以从可编辑的模板开始。"
    />
    <div
      v-for="{ item, depth } in rows"
      :key="item.id"
      class="category-edit-row"
      :style="{ paddingLeft: depth * 24 + 12 + 'px' }"
      draggable="true"
      @dragstart="dragged = item.id"
      @dragover.prevent
      @drop.prevent.stop="ui.run(() => dropped(item.id))"
    >
      <Icon name="GripVertical" :size="16" /><button
        v-if="(tree.children.get(item.id) || []).length"
        class="icon-button"
        :aria-label="'展开或收起' + item.name"
        @click="toggle(item.id)"
      >
        <Icon :name="expanded.has(item.id) ? 'ChevronDown' : 'ChevronRight'" :size="15" /></button
      ><span v-else class="icon-button" aria-hidden="true" /><Icon
        :name="item.icon"
        :style="{ color: item.color }"
      />
      <div class="grow category-path-label" :title="tree.path(item.id)">
        <strong>{{ item.name }}</strong><small class="muted">{{ tree.path(item.id) }}</small>
      </div>
      <span class="muted small">{{ tree.count(item.id) }} 本</span
      ><button class="icon-button" aria-label="上移分类" @click="ui.run(() => reorder(item, -1))">
        ↑</button
      ><button class="icon-button" aria-label="下移分类" @click="ui.run(() => reorder(item, 1))">
        ↓</button
      ><button class="icon-button" aria-label="新建子分类" @click="edit(item.id)">
        <Icon name="Plus" :size="16" /></button
      ><button class="icon-button" aria-label="编辑分类或拆分" @click="editing = { ...item }">
        <Icon name="Pencil" :size="16" /></button
      ><button
        class="button small-button"
        @click="
          remove = item;
          target = '';
          merging = true;
        "
      >
        合并</button
      ><button
        class="icon-button"
        aria-label="删除分类"
        @click="
          remove = item;
          target = item.parentId || '';
          merging = false;
        "
      >
        <Icon name="Trash2" :size="16" /></button
      ><RouterLink
        class="icon-button"
        :to="{ path: '/library', query: { category: item.id } }"
        aria-label="查看分类书籍"
        ><Icon name="ArrowUpRight" :size="16"
      /></RouterLink>
    </div>
  </div>
  <div class="callout">
    拆分分类：新建子分类后，在馆藏中多选书籍并批量移动。删除或合并分类始终保留书籍；分类与书单互相独立。
  </div>
  <Modal v-if="editing" title="分类设置" @close="editing = undefined"
    ><form id="category-form" class="form-grid" @submit.prevent="ui.run(commit)">
      <label class="span-2">分类名称<input v-model="editing.name" required autofocus /></label
      ><label class="span-2"
        >父分类<select v-model="editing.parentId">
          <option :value="null">顶级分类</option>
          <option
            v-for="c in categories.filter((c) => !editingSubtree.has(c.id))"
            :key="c.id"
            :value="c.id"
          >
            {{ tree.path(c.id) }}
          </option>
        </select></label
      ><label>分类颜色<input v-model="editing.color" type="color" /></label
      ><label
        >图标<select v-model="editing.icon">
          <option
            v-for="n in ['Folder', 'BookOpen', 'Library', 'Layers', 'Monitor', 'Star']"
            :key="n"
          >
            {{ n }}
          </option>
        </select></label
      >
    </form>
    <template #footer
      ><button class="button primary" form="category-form" type="submit">保存分类</button></template
    ></Modal
  ><Modal v-if="remove" :title="merging ? '合并分类' : '删除分类'" @close="remove = undefined"
    ><p>
      「{{ tree.path(remove.id) }}」及其 {{ tree.descendants(remove.id).length - 1 }} 个子分类、{{
        tree.count(remove.id)
      }}
      本书将转移。书籍和文件不会被删除。
    </p>
    <label
      >目标分类<select v-model="target">
        <option value="">待分类</option>
        <option
          v-for="c in categories.filter((c) => !removingSubtree.has(c.id))"
          :key="c.id"
          :value="c.id"
        >
          {{ tree.path(c.id) }}
        </option>
      </select></label
    ><template #footer
      ><button class="button" @click="remove = undefined">取消</button
      ><button class="button primary" @click="ui.run(deleteCategory)">
        确认{{ merging ? '合并' : '删除分类' }}
      </button></template
    ></Modal
  >
</template>
