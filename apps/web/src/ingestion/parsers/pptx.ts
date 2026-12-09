import { PIPELINE_VERSIONS } from '@study-coach/core';
import { readZipEntries } from '../safe-zip';
import { IngestionError, type ParsedDocument, type ParsedUnit, type VisualRegion } from '../types';
import { scanXml } from '../xml';

const MAX_SLIDES = 1_000;
const decoder = new TextDecoder('utf-8');

function relationships(xml: string | undefined): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  if (!xml) return map;
  for (const event of scanXml(xml)) {
    if (event.type === 'open' && event.name === 'Relationship' && event.attrs.Id && event.attrs.Target) {
      // External targets (URLs) are ignored: nothing is ever fetched.
      if (event.attrs.TargetMode === 'External') continue;
      map.set(event.attrs.Id, { target: event.attrs.Target, type: event.attrs.Type ?? '' });
    }
  }
  return map;
}

/** Resolves "../notesSlides/notesSlide1.xml" relative to "ppt/slides/". */
function resolve(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

interface SlideContent {
  title: string;
  paragraphs: string[];
  tables: string[];
  hasPicture: boolean;
  hasChart: boolean;
}

function parseSlideXml(xml: string, skipPlaceholderTypes: Set<string>): SlideContent {
  const content: SlideContent = { title: '', paragraphs: [], tables: [], hasPicture: false, hasChart: false };
  let shapeIsTitle = false;
  let shapeSkipped = false;
  let inShape = 0;
  let inText = false;
  let paragraph = '';
  let tableDepth = 0;
  let row: string[] = [];
  let rows: string[][] = [];
  let cell = '';
  for (const event of scanXml(xml)) {
    if (event.type === 'open') {
      switch (event.name) {
        case 'p:sp':
          inShape += 1;
          shapeIsTitle = false;
          shapeSkipped = false;
          break;
        case 'p:ph': {
          const type = event.attrs.type ?? '';
          if (type === 'title' || type === 'ctrTitle') shapeIsTitle = true;
          if (skipPlaceholderTypes.has(type)) shapeSkipped = true;
          break;
        }
        case 'a:p':
          paragraph = '';
          break;
        case 'a:t':
          if (!event.selfClosing) inText = true;
          break;
        case 'a:br':
          paragraph += '\n';
          break;
        case 'p:pic':
          content.hasPicture = true;
          break;
        case 'c:chart':
          content.hasChart = true;
          break;
        case 'a:tbl':
          tableDepth += 1;
          rows = [];
          break;
        case 'a:tr':
          row = [];
          break;
        case 'a:tc':
          cell = '';
          break;
      }
    } else if (event.type === 'text') {
      if (inText) paragraph += event.text;
    } else {
      switch (event.name) {
        case 'a:t':
          inText = false;
          break;
        case 'a:p': {
          const value = paragraph.replace(/[ \t]+/g, ' ').trim();
          if (!value || shapeSkipped) break;
          if (tableDepth > 0) cell = cell ? `${cell} ${value}` : value;
          else if (shapeIsTitle && inShape > 0) content.title = content.title ? `${content.title} ${value}` : value;
          else content.paragraphs.push(value);
          break;
        }
        case 'p:sp':
          inShape -= 1;
          break;
        case 'a:tc':
          row.push(cell);
          break;
        case 'a:tr':
          rows.push(row);
          break;
        case 'a:tbl':
          tableDepth -= 1;
          if (rows.length > 0) content.tables.push(rows.map((r) => r.join(' | ')).join('\n'));
          break;
      }
    }
  }
  return content;
}

/**
 * PPTX extraction: slide text in presentation order with slide numbers,
 * tables, and speaker notes. Slides whose content is only pictures or charts
 * are flagged for visual extraction and kept as placeholders, never dropped.
 */
export function parsePptx(bytes: Uint8Array): ParsedDocument {
  const files = readZipEntries(
    bytes,
    (name) =>
      name === 'ppt/presentation.xml' ||
      name === 'ppt/_rels/presentation.xml.rels' ||
      /^ppt\/slides\/slide\d+\.xml$/.test(name) ||
      /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/.test(name) ||
      /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name),
  );
  const text = (name: string) => {
    const data = files.get(name);
    return data ? decoder.decode(data) : undefined;
  };
  const presentation = text('ppt/presentation.xml');
  if (!presentation) throw new IngestionError('CORRUPTED', 'This .pptx file has no presentation data.');
  const presRels = relationships(text('ppt/_rels/presentation.xml.rels'));

  const slidePaths: string[] = [];
  for (const event of scanXml(presentation)) {
    if (event.type === 'open' && event.name === 'p:sldId') {
      const rel = presRels.get(event.attrs['r:id'] ?? '');
      if (rel) slidePaths.push(resolve('ppt', rel.target));
    }
  }
  if (slidePaths.length === 0) {
    // Fall back to file order when the slide list is missing.
    slidePaths.push(
      ...[...files.keys()]
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1])),
    );
  }
  if (slidePaths.length > MAX_SLIDES) throw new IngestionError('ARCHIVE_LIMIT', `Presentations with more than ${MAX_SLIDES} slides are not supported.`);

  const units: ParsedUnit[] = [];
  const warnings = new Set<string>();
  const visualRegions: VisualRegion[] = [];

  slidePaths.forEach((path, index) => {
    const slide = index + 1;
    const xml = text(path);
    if (!xml) {
      warnings.add('Some slides could not be read.');
      return;
    }
    const content = parseSlideXml(xml, new Set(['sldNum', 'dt', 'ftr']));
    if (content.title) units.push({ kind: 'heading', level: 1, text: content.title, slide });
    for (const paragraph of content.paragraphs) units.push({ kind: 'paragraph', text: paragraph, slide });
    for (const table of content.tables) {
      units.push({ kind: 'table', text: table, slide });
      warnings.add('Tables were converted to plain text rows.');
    }
    const bodyChars = content.paragraphs.join(' ').length + content.tables.join(' ').length;
    if (content.hasPicture || content.hasChart) {
      const kind = content.hasChart ? 'chart' : 'image or diagram';
      if (bodyChars < 40) {
        visualRegions.push({ slide, reason: `Slide content is an ${kind}${content.title ? ` (“${content.title.slice(0, 80)}”)` : ''}` });
        units.push({ kind: 'visual_placeholder', text: `[Slide ${slide}: ${content.title || 'untitled'} — this ${kind} requires visual extraction]`, slide });
      } else {
        visualRegions.push({ slide, reason: `Slide includes an ${kind} that was not analysed` });
      }
      warnings.add('Some slides contain images, diagrams or charts that were not analysed.');
    }
    const relsPath = path.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels');
    for (const rel of relationships(text(relsPath)).values()) {
      if (!rel.type.endsWith('/notesSlide')) continue;
      const notesXml = text(resolve('ppt/slides', rel.target));
      if (!notesXml) continue;
      const notes = parseSlideXml(notesXml, new Set(['sldImg', 'sldNum', 'dt', 'ftr', 'hdr']));
      const notesText = notes.paragraphs.join(' ').trim();
      if (notesText) units.push({ kind: 'speaker_notes', text: notesText, slide });
    }
  });

  if (units.length === 0) throw new IngestionError('EMPTY', 'This presentation has no readable text.');
  return {
    format: 'pptx',
    parserVersion: PIPELINE_VERSIONS.parser,
    units,
    slideCount: slidePaths.length,
    warnings: [...warnings],
    visualRegions,
    requiresVisualExtraction: visualRegions.length > 0,
  };
}
