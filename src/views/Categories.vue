<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import type { Category } from '../models/types';
import { entity } from '../utils/core';
import { saveCategory, removeCategory, descendants, batchEdit } from '../services/library';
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
const rows = computed(() => {
  const out: Array<{ item: Category; depth: number }> = [];
  function walk(parentId: string | null, depth: number) {
    for (const item of categories.value
      .filter((c) => c.parentId === parentId)
      .sort((a, b) => a.order - b.order)) {
      out.push({ item, depth });
      if (expanded.value.has(item.id) || query.value) walk(item.id, depth + 1);
    }
  }
  walk(null, 0);
  return out.filter((r) => !query.value || r.item.name.includes(query.value));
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
  const groups: Record<string, string[]> = {
    自然科学: ['数学', '物理学', '化学'],
    工程与技术: ['计算机科学', '电子工程'],
    社会科学: ['经济学', '金融学', '心理学', '法学'],
    人文学科: ['哲学', '历史学', '文学'],
    语言学习: ['英语', '其他语言'],
  };
  for (const [name, children] of Object.entries(groups)) {
    const parent = {
      ...entity(),
      name,
      parentId: null,
      color: '#587a8b',
      icon: 'Folder',
      order: categories.value.length,
    };
    await saveCategory(parent);
    for (const child of children)
      await saveCategory({
        ...entity(),
        name: child,
        parentId: parent.id,
        color: parent.color,
        icon: 'Folder',
        order: 0,
      });
  }
  ui.notify('已建立可自由修改的初始分类');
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
      <button v-if="!categories.length" class="button" @click="ui.run(template)">
        使用学科模板</button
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
        class="icon-button"
        :aria-label="'展开或收起' + item.name"
        @click="toggle(item.id)"
      >
        <Icon :name="expanded.has(item.id) ? 'ChevronDown' : 'ChevronRight'" :size="15" /></button
      ><Icon :name="item.icon" :style="{ color: item.color }" /><strong class="grow">{{
        item.name
      }}</strong
      ><span class="muted small"
        >{{
          store.books.filter((b) => !b.deletedAt && b.categoryIds.includes(item.id)).length
        }}
        本</span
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
            v-for="c in categories.filter(
              (c) => !descendants(categories, editing!.id).includes(c.id),
            )"
            :key="c.id"
            :value="c.id"
          >
            {{ c.name }}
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
    ><p>「{{ remove.name }}」及其子分类中的书籍将转移到指定分类。书籍和文件不会被删除。</p>
    <label
      >目标分类<select v-model="target">
        <option value="">待分类</option>
        <option
          v-for="c in categories.filter((c) => !descendants(categories, remove!.id).includes(c.id))"
          :key="c.id"
          :value="c.id"
        >
          {{ c.name }}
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
