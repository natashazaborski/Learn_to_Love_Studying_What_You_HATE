import { IngestionError } from './types';

export type XmlEvent =
  | { type: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { type: 'close'; name: string }
  | { type: 'text'; text: string };

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * Minimal streaming XML scanner for Office documents. It deliberately does
 * not process DTDs, external entities or custom entity definitions (rejecting
 * any DOCTYPE), which prevents XXE and "billion laughs" expansion. Works in
 * Web Workers, where DOMParser is unavailable.
 */
export function* scanXml(xml: string): Generator<XmlEvent> {
  let i = 0;
  const length = xml.length;
  while (i < length) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      const text = xml.slice(i);
      if (text) yield { type: 'text', text: decodeEntities(text) };
      return;
    }
    if (lt > i) yield { type: 'text', text: decodeEntities(xml.slice(i, lt)) };
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end === -1 ? length : end + 3;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      yield { type: 'text', text: xml.slice(lt + 9, end === -1 ? length : end) };
      i = end === -1 ? length : end + 3;
      continue;
    }
    if (xml.startsWith('<!', lt)) throw new IngestionError('CORRUPTED', 'The document contains an XML declaration type that is not allowed.');
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      i = end === -1 ? length : end + 2;
      continue;
    }
    const gt = xml.indexOf('>', lt + 1);
    if (gt === -1) throw new IngestionError('CORRUPTED', 'The document contains malformed XML.');
    const raw = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (raw.startsWith('/')) {
      yield { type: 'close', name: raw.slice(1).trim() };
      continue;
    }
    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const nameEnd = body.search(/[\s/]/);
    const name = nameEnd === -1 ? body : body.slice(0, nameEnd);
    const attrs: Record<string, string> = {};
    if (nameEnd !== -1) {
      for (const match of body.slice(nameEnd).matchAll(ATTR)) attrs[match[1]!] = decodeEntities(match[2] ?? match[3] ?? '');
    }
    yield { type: 'open', name, attrs, selfClosing };
    if (selfClosing) yield { type: 'close', name };
  }
}
