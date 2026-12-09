import type { STRUCTURAL_THEMES } from '../constants';
import { jaccard, titleTokens } from '../text/normalize';

type Theme = (typeof STRUCTURAL_THEMES)[number];

export interface ConceptForMatching {
  title: string;
  canonicalDefinition: string;
  keyTerms: readonly string[];
  mechanismTags: readonly Theme[];
}

export interface InterestForMatching {
  id: string;
  name: string;
  description: string;
  vocabulary: readonly string[];
  examples: readonly string[];
  structuralThemes: readonly Theme[];
  importance: number;
  approvedForPersonalization: boolean;
}

export interface InterestMatch {
  interestId: string;
  score: number;
  sharedThemes: Theme[];
  reason: string;
}

/**
 * Local, zero-cost relevance between a concept and the student's approved
 * interests (Phase 02 §17, cost-conscious generation). Structural themes
 * dominate: "scarcity and competition" links inflation to GPU shortages even
 * though the words differ. Excluded topics and unapproved interests never match.
 */
export function rankInterestsForConcept(
  concept: ConceptForMatching,
  interests: readonly InterestForMatching[],
  exclusions: readonly string[] = [],
): InterestMatch[] {
  const conceptWords = new Set([...titleTokens(concept.title), ...concept.keyTerms.flatMap(titleTokens), ...titleTokens(concept.canonicalDefinition)]);
  const excluded = exclusions.map((e) => e.toLowerCase().trim()).filter(Boolean);

  return interests
    .filter((interest) => interest.approvedForPersonalization)
    .filter((interest) => !excluded.some((topic) => interest.name.toLowerCase().includes(topic)))
    .map((interest) => {
      const sharedThemes = concept.mechanismTags.filter((theme) => interest.structuralThemes.includes(theme));
      const interestWords = [interest.name, interest.description, ...interest.vocabulary, ...interest.examples].flatMap(titleTokens);
      const lexical = jaccard(conceptWords, interestWords);
      const themeScore = concept.mechanismTags.length > 0 ? sharedThemes.length / concept.mechanismTags.length : 0;
      const score = Math.round((0.6 * themeScore + 0.25 * Math.min(lexical * 4, 1) + 0.15 * (interest.importance / 5)) * 1000) / 1000;
      const reason =
        sharedThemes.length > 0
          ? `Shares the pattern${sharedThemes.length > 1 ? 's' : ''} ${sharedThemes.map((t) => t.replaceAll('_', ' ')).join(', ')}`
          : lexical > 0
            ? 'Shares vocabulary with the concept'
            : 'Matched on interest importance only';
      return { interestId: interest.id, score, sharedThemes, reason };
    })
    .sort((a, b) => b.score - a.score || a.interestId.localeCompare(b.interestId));
}
