import JSZip from 'jszip';
export interface Metadata {
  title?: string;
  authors?: string[];
  publisher?: string;
  isbn?: string;
  language?: string;
  publishedAt?: string;
  description?: string;
  edition?: string;
  pages?: number;
  hasText?: boolean;
  hasOutline?: boolean;
  cover?: Blob;
  fileCreatedAt?: string;
  warning?: string;
  source: 'filename' | 'document';
}
export function filenameMetadata(filename: string): Metadata {
  const base = filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();
  const edition = base.match(
    /(?:第[一二三四五六七八九十\d]+版|\d+(?:st|nd|rd|th)?\s+Edition)/i,
  )?.[0];
  return {
    title: base,
    edition,
    language: /^[a-z\d\s\-.,()]+$/i.test(base) ? 'en' : undefined,
    source: 'filename',
  };
}
export async function extractMetadata(file: File): Promise<Metadata> {
  const base = filenameMetadata(file.name);
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (ext === 'epub') {
    if (file.size > 128 * 1024 * 1024)
      return { ...base, warning: 'EPUB 超过 128 MB，跳过内存解压，仍可正常登记。' };
    const zip = await JSZip.loadAsync(file);
    const container = await zip.file('META-INF/container.xml')?.async('text');
    if (!container) throw new Error('EPUB 缺少 container.xml');
    const parser = new DOMParser();
    const doc = parser.parseFromString(container, 'application/xml');
    const opfPath = doc.getElementsByTagName('rootfile')[0]?.getAttribute('full-path');
    if (!opfPath) throw new Error('EPUB 缺少 OPF 路径');
    const opf = await zip.file(opfPath)?.async('text');
    if (!opf) throw new Error('EPUB 无法读取 OPF');
    const xml = parser.parseFromString(opf, 'application/xml');
    const text = (tag: string) =>
      xml.getElementsByTagNameNS('*', tag)[0]?.textContent?.trim() || undefined;
    const m: Metadata = {
      ...base,
      title: text('title') || base.title,
      authors: Array.from(xml.getElementsByTagNameNS('*', 'creator'))
        .map((x) => x.textContent?.trim() || '')
        .filter(Boolean),
      publisher: text('publisher'),
      language: text('language'),
      publishedAt: text('date'),
      description: (text('description') || '').replace(/<[^>]*>/g, ''),
      source: 'document',
    };
    const identifiers = Array.from(xml.getElementsByTagNameNS('*', 'identifier')).map(
      (x) => x.textContent || '',
    );
    m.isbn = identifiers
      .map((x) => x.replace(/^(urn:)?isbn:/i, '').replace(/[-\s]/g, ''))
      .find((x) => /^(\d{13}|\d{9}[\dX])$/.test(x));
    const metas = Array.from(xml.getElementsByTagName('meta'));
    const coverId = metas.find((x) => x.getAttribute('name') === 'cover')?.getAttribute('content');
    const items = Array.from(xml.getElementsByTagName('item'));
    const cover = items.find(
      (x) => x.id === coverId || x.getAttribute('properties')?.split(' ').includes('cover-image'),
    );
    if (cover) {
      const path = new URL(
        cover.getAttribute('href') || '',
        `https://epub.local/${opfPath}`,
      ).pathname.slice(1);
      const entry = zip.file(decodeURIComponent(path));
      if (entry) {
        const blob = await entry.async('blob');
        if (
          blob.size < 5 * 1024 * 1024 &&
          /^image\/(png|jpeg|webp|gif)$/.test(cover.getAttribute('media-type') || '')
        )
          m.cover = new Blob([blob], { type: cover.getAttribute('media-type')! });
      }
    }
    return m;
  }
  if (ext === 'pdf') {
    if (file.size > 128 * 1024 * 1024)
      return { ...base, warning: 'PDF 超过 128 MB，跳过元数据解析。指纹仍完整分块计算。' };
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).href;
    const loading = pdfjs.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      useSystemFonts: true,
    });
    const pdf = await loading.promise;
    try {
      const metadata = await pdf.getMetadata();
      const info = metadata.info as Record<string, any>;
      const page = await pdf.getPage(1);
      const text = await page.getTextContent();
      const viewport = page.getViewport({
        scale: Math.min(240 / page.getViewport({ scale: 1 }).width, 1),
      });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      const cover = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.75));
      return {
        ...base,
        title: info.Title?.trim() || base.title,
        authors: info.Author ? [info.Author] : [],
        pages: pdf.numPages,
        hasText: text.items.length > 0,
        hasOutline: !!(await pdf.getOutline())?.length,
        fileCreatedAt: info.CreationDate,
        cover: cover || undefined,
        source: 'document',
      };
    } finally {
      await loading.destroy();
    }
  }
  return base;
}
