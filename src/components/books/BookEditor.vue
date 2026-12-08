<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { db } from '../../database/db';
import type { Book } from '../../models/types';
import { readLabels } from '../../models/types';
import { newBook, splitTerms } from '../../utils/core';
import { saveBook } from '../../services/library';
import { categoryIndex } from '../../services/categories';
import { useLibrary } from '../../stores/library';
import { useUI } from '../../stores/ui';
import Modal from '../common/Modal.vue';
import CategoryCascade from '../categories/CategoryCascade.vue';
const props = defineProps<{ id: string }>();
const emit = defineEmits<{ close: [] }>();
const store = useLibrary(),
  ui = useUI();
const book = ref<Book>(newBook());
const authors = ref(''),
  tags = ref(''),
  translators = ref(''),
  editors = ref('');
const saving = ref(false);
const cover = ref<File>();
const editionName = ref('默认版本');
const categorySearch = ref('');
const auxiliaryChoice = ref('');
const categories = computed(() => categoryIndex(store.categories));
const auxiliaryIds = computed(() =>
  book.value.categoryIds.filter((id) => id !== book.value.primaryCategoryId),
);
const auxiliaryOptions = computed(() =>
  [...categories.value.byId.values()]
    .filter((c) => !book.value.categoryIds.includes(c.id))
    .map((c) => ({ id: c.id, path: categories.value.path(c.id) }))
    .filter((c) => c.path.toLocaleLowerCase().includes(categorySearch.value.toLocaleLowerCase()))
    .sort((a, b) => a.path.localeCompare(b.path, 'zh-CN-u-co-pinyin'))
    .slice(0, 80),
);
function setPrimary(id?: string) {
  const previous = book.value.primaryCategoryId;
  book.value.categoryIds = book.value.categoryIds.filter((x) => x !== previous && x !== id);
  if (id) book.value.categoryIds.unshift(id);
  book.value.primaryCategoryId = id;
}
function addAuxiliary() {
  if (auxiliaryChoice.value && !book.value.categoryIds.includes(auxiliaryChoice.value))
    book.value.categoryIds.push(auxiliaryChoice.value);
  auxiliaryChoice.value = '';
}
onMounted(async () => {
  if (props.id) {
    const b = await db.books.get(props.id);
    if (b) {
      book.value = {
        ...b,
        primaryCategoryId:
          b.primaryCategoryId || (b.categoryIds.length === 1 ? b.categoryIds[0] : undefined),
      };
      authors.value = b.authors.join('、').replaceAll('、', ', ');
      tags.value = b.tags.join(', ');
      translators.value = b.translators.join(', ');
      editors.value = b.editors.join(', ');
    }
  }
});
async function submit() {
  saving.value = true;
  try {
    const b = {
      ...book.value,
      authors: splitTerms(authors.value),
      tags: splitTerms(tags.value),
      translators: splitTerms(translators.value),
      editors: splitTerms(editors.value),
    };
    if (b.categoryIds.length > 1 && !b.primaryCategoryId)
      throw new Error('这本书有多个分类，请先确认主分类');
    if (cover.value) {
      if (
        cover.value.size > 5 * 1024 * 1024 ||
        !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(cover.value.type)
      )
        throw new Error('封面请选择 5 MB 以内的 PNG、JPEG、WebP 或 GIF');
      b.coverId = crypto.randomUUID();
      await db.covers.put({ id: b.coverId, blob: cover.value });
    }
    await saveBook(b, editionName.value);
    ui.notify('书籍已保存');
    emit('close');
  } catch (e) {
    ui.notify(e instanceof Error ? e.message : String(e), true);
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <Modal :title="id ? '编辑书籍' : '添加一本书'" wide @close="emit('close')"
    ><form id="book-form" class="form-grid" @submit.prevent="submit">
      <label class="span-2"
        >书名 <span class="required">*</span
        ><input
          v-model="book.title"
          required
          maxlength="1000"
          autofocus
          placeholder="输入完整书名" /></label
      ><label>英文书名<input v-model="book.englishTitle" /></label
      ><label>原始书名<input v-model="book.originalTitle" /></label
      ><label class="span-2">副标题<input v-model="book.subtitle" /></label
      ><label>作者<input v-model="authors" placeholder="多位作者以逗号分隔" /></label
      ><label>译者<input v-model="translators" /></label
      ><label>编者<input v-model="editors" /></label
      ><label>出版社<input v-model="book.publisher" /></label
      ><label>出版日期<input v-model="book.publishedAt" placeholder="如 2024-06" /></label
      ><label>语言<input v-model="book.language" placeholder="zh / en" /></label
      ><label>ISBN-13<input v-model="book.isbn13" maxlength="17" /></label
      ><label>ISBN-10<input v-model="book.isbn10" maxlength="13" /></label
      ><label v-if="!id">初始版本名称<input v-model="editionName" /></label>
      <div class="span-2 category-editor">
        <CategoryCascade
          :categories="store.categories"
          :model-value="book.primaryCategoryId"
          @update:model-value="setPrimary"
        />
        <div class="category-auxiliary">
          <span class="muted small">辅助分类</span>
          <div class="tag-list">
            <span v-for="id in auxiliaryIds" :key="id" class="tag">
              {{ categories.path(id) }}
              <button
                type="button"
                :aria-label="`移除辅助分类 ${categories.path(id)}`"
                @click="book.categoryIds = book.categoryIds.filter((x) => x !== id)"
              >
                ×
              </button>
            </span>
          </div>
          <div class="category-auxiliary-add">
            <input v-model="categorySearch" aria-label="搜索辅助分类" placeholder="搜索分类路径" />
            <select v-model="auxiliaryChoice" aria-label="选择辅助分类">
              <option value="">选择辅助分类</option>
              <option v-for="c in auxiliaryOptions" :key="c.id" :value="c.id">{{ c.path }}</option>
            </select>
            <button class="button" type="button" :disabled="!auxiliaryChoice" @click="addAuxiliary">
              添加
            </button>
          </div>
        </div>
      </div>
      <label class="span-2"
        >标签<input v-model="tags" placeholder="用逗号分隔，例如：经典教材、人工智能" /></label
      ><label
        >阅读状态<select v-model="book.status">
          <option v-for="(label, key) in readLabels" :key="key" :value="key">{{ label }}</option>
        </select></label
      ><label
        >阅读进度（%）<input
          v-model.number="book.progress"
          type="number"
          min="0"
          max="100" /></label
      ><label>当前页码<input v-model.number="book.currentPage" type="number" min="0" /></label
      ><label
        >评分<select v-model.number="book.rating">
          <option :value="0">未评分</option>
          <option v-for="n in 5" :key="n" :value="n">{{ '★'.repeat(n) }}</option>
        </select></label
      ><label
        >封面图片<input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          @change="cover = ($event.target as HTMLInputElement).files?.[0]" /></label
      ><label class="checkbox-label"
        ><input v-model="book.favorite" type="checkbox" />加入我的收藏</label
      ><label class="span-2">内容简介<textarea v-model="book.description" rows="3" /></label
      ><label class="span-2">个人备注与阅读笔记<textarea v-model="book.notes" rows="3" /></label>
    </form>
    <template #footer
      ><span class="muted small">所有信息保存在本地，可随时修改</span
      ><button class="button" @click="emit('close')">取消</button
      ><button class="button primary" type="submit" form="book-form" :disabled="saving">
        {{ saving ? '保存中…' : '保存书籍' }}
      </button></template
    ></Modal
  >
</template>
