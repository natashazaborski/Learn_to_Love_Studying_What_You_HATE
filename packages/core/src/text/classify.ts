import type { DOCUMENT_FORMATS, DOCUMENT_KINDS } from '../constants';

type DocumentKind = (typeof DOCUMENT_KINDS)[number];
type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export interface ClassificationSuggestion {
  kind: DocumentKind;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

const FILENAME_RULES: ReadonlyArray<readonly [RegExp, DocumentKind, 'high' | 'medium', string]> = [
  [/\b(exam|test|final|midterm)\s*(outline|scope|guide|coverage|topics)\b|\bsyllabus\b|\bcourse\s*outline\b|\bstudy\s*guide\b|\breview\s*sheet\b/, 'exam_outline', 'high', 'Filename names an exam outline or syllabus'],
  [/\b(rubric|marking|grading)\b/, 'marking_rubric', 'high', 'Filename mentions a marking rubric'],
  [/\b(answers?|solutions?|answer\s*key|memo)\b/, 'answer_key', 'high', 'Filename mentions answers or solutions'],
  [/\b(practice|sample|mock)\b/, 'practice_assessment', 'high', 'Filename mentions practice material'],
  [/\bquiz(zes)?\b/, 'quiz', 'high', 'Filename mentions a quiz'],
  [/\b(assignment|homework|problem\s*set|pset)\b/, 'assignment', 'high', 'Filename mentions an assignment'],
  [/\b(past|previous|old)\s*(exam|paper|test)s?\b|\b(midterm|final)\s*(exam|paper)?\s*(20\d\d)?\b/, 'previous_exam', 'medium', 'Filename suggests a previous exam'],
  [/\bslides?\b|\bdeck\b/, 'lecture_slides', 'high', 'Filename mentions slides'],
  [/\b(notes?|handout)\b/, 'lecture_notes', 'medium', 'Filename mentions notes'],
  [/\b(lecture|lec|week|class)\s*\d*\b/, 'lecture_notes', 'medium', 'Filename mentions a lecture'],
  [/\b(chapter|ch\s*\d+|reading|textbook|article)\b/, 'textbook_reading', 'medium', 'Filename mentions a reading or chapter'],
];

/**
 * Deterministic first-pass classification from filename, format and structure.
 * Low-confidence results are sent to the model (document.classify); students
 * can always correct the result.
 */
export function suggestDocumentKind(input: {
  fileName: string;
  format: DocumentFormat;
  headings: readonly string[];
  excerpt: string;
}): ClassificationSuggestion {
  const name = input.fileName
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[_\-.]+/g, ' ');
  for (const [pattern, kind, confidence, reason] of FILENAME_RULES) {
    if (pattern.test(name)) {
      if (kind === 'lecture_notes' && input.format === 'pptx') return { kind: 'lecture_slides', confidence: 'high', reason: 'Lecture presentation file' };
      return { kind, confidence, reason };
    }
  }
  const body = `${input.headings.join('\n')}\n${input.excerpt}`.toLowerCase();
  if (/\b(the|this) (final |midterm )?exam (will )?(cover|assess|include)s?\b|\bexaminable\b|\bexam scope\b/.test(body)) {
    return { kind: 'exam_outline', confidence: 'medium', reason: 'Text describes what the exam covers' };
  }
  if (/\b(answer|solution)\s*[:\d]/.test(body) && /\bquestion\s*\d/.test(body)) {
    return { kind: 'answer_key', confidence: 'low', reason: 'Text contains questions with answers' };
  }
  if ((body.match(/\b(question|q)\s*\d+\b/g) ?? []).length >= 2) {
    return { kind: 'practice_assessment', confidence: 'low', reason: 'Text contains numbered questions' };
  }
  if (input.format === 'pptx') return { kind: 'lecture_slides', confidence: 'medium', reason: 'Presentation file' };
  if (input.format === 'image') return { kind: 'unknown', confidence: 'low', reason: 'Image file; content needs visual extraction' };
  return { kind: 'unknown', confidence: 'low', reason: 'No clear signal from filename or structure' };
}
