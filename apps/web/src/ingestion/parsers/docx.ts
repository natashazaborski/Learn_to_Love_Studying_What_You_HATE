import { PIPELINE_VERSIONS } from '@study-coach/core';
import { readZipEntries } from '../safe-zip';
import { IngestionError, type ParsedDocument, type ParsedUnit, type VisualRegion } from '../types';
import { scanXml } from '../xml';

/**
 * DOCX text extraction through the hardened ZIP reader and DTD-free XML
 * scanner. Only word/document.xml is read: no macros, embedded objects,
 * external relationships or remote templates are touched.
 */
export function parseDocx(bytes: Uint8Array): ParsedDocument {
  const files = readZipEntries(bytes, (name) => name === 'word/document.xml');
  const documentXml = files.get('word/document.xml');
  if (!documentXml) throw new IngestionError('CORRUPTED', 'This .docx file has no document body.');
  const xml = new TextDecoder('utf-8').decode(documentXml);

  const units: ParsedUnit[] = [];
  const warnings = new Set<string>();
  const visualRegions: VisualRegion[] = [];
  let lastHeading = '';

  let inParagraph = false;
  let inText = false;
  let inMath = 0;
  let text = '';
  let mathText = '';
  let headingLevel: number | undefined;
  let listItem = false;
  let paragraphHasDrawing = false;
  let tableDepth = 0;
  let row: string[] = [];
  let rows: string[][] = [];
  let cell: string[] = [];

  for (const event of scanXml(xml)) {
    if (event.type === 'open') {
      switch (event.name) {
        case 'w:p':
          inParagraph = true;
          text = '';
          headingLevel = undefined;
          listItem = false;
          paragraphHasDrawing = false;
          break;
        case 'w:pStyle': {
          const style = event.attrs['w:val'] ?? '';
          const match = /^(?:Heading|heading)\s*(\d)$/.exec(style);
          if (match) headingLevel = Number(match[1]);
          else if (/^Title$/i.test(style)) headingLevel = 1;
          break;
        }
        case 'w:numPr':
          listItem = true;
          break;
        case 'w:t':
          if (!event.selfClosing) inText = true;
          break;
        case 'w:tab':
          if (inParagraph) text += '\t';
          break;
        case 'w:br':
        case 'w:cr':
          if (inParagraph) text += '\n';
          break;
        case 'm:oMath':
        case 'm:oMathPara':
          inMath += 1;
          if (inMath === 1) mathText = '';
          break;
        case 'w:drawing':
        case 'w:pict':
        case 'w:object':
          paragraphHasDrawing = true;
          break;
        case 'w:tbl':
          tableDepth += 1;
          if (tableDepth === 1) rows = [];
          break;
        case 'w:tr':
          row = [];
          break;
        case 'w:tc':
          cell = [];
          break;
      }
    } else if (event.type === 'text') {
      if (inMath > 0) mathText += event.text;
      else if (inText) text += event.text;
    } else {
      switch (event.name) {
        case 'w:t':
          inText = false;
          break;
        case 'm:oMath':
        case 'm:oMathPara':
          inMath -= 1;
          if (inMath === 0) {
            text += `[equation: ${mathText.trim() || 'not readable'}]`;
            warnings.add('Equations were extracted as plain text and may have lost their layout.');
          }
          break;
        case 'w:p': {
          inParagraph = false;
          const value = text.replace(/[ \t]+/g, ' ').trim();
          if (paragraphHasDrawing) {
            warnings.add('The document contains images or drawings that were not analysed.');
            visualRegions.push({ reason: `Image or drawing${lastHeading ? ` near “${lastHeading.slice(0, 80)}”` : ''}` });
          }
          if (!value) break;
          if (tableDepth > 0) cell.push(value);
          else if (headingLevel) {
            units.push({ kind: 'heading', level: headingLevel, text: value });
            lastHeading = value;
          } else units.push({ kind: listItem ? 'list_item' : 'paragraph', text: value });
          break;
        }
        case 'w:tc':
          row.push(cell.join(' '));
          break;
        case 'w:tr':
          if (tableDepth === 1) rows.push(row);
          break;
        case 'w:tbl':
          tableDepth -= 1;
          if (tableDepth === 0 && rows.length > 0) {
            units.push({ kind: 'table', text: rows.map((r) => r.join(' | ')).join('\n') });
            warnings.add('Tables were converted to plain text rows.');
          }
          break;
      }
    }
  }
  if (units.length === 0) {
    if (visualRegions.length > 0) {
      return {
        format: 'docx',
        parserVersion: PIPELINE_VERSIONS.parser,
        units: [{ kind: 'visual_placeholder', text: '[This document contains only images; visual extraction is required]' }],
        warnings: [...warnings],
        visualRegions,
        requiresVisualExtraction: true,
      };
    }
    throw new IngestionError('EMPTY', 'This document has no readable text.');
  }
  return {
    format: 'docx',
    parserVersion: PIPELINE_VERSIONS.parser,
    units,
    warnings: [...warnings],
    visualRegions,
    requiresVisualExtraction: visualRegions.length > 0,
  };
}
