import { computePriority, dependentCounts, topologicalOrder, type Concept, type ConceptDependency, type PriorityResult } from '@study-coach/core';

export interface RankedConcept {
  concept: Concept;
  priority: PriorityResult;
  dependents: number;
}

/** Provisional attention ranking (deterministic). Not a prediction of exam content or grades. */
export function rankConcepts(concepts: Concept[], dependencies: ConceptDependency[], selfConfidence: number | null): RankedConcept[] {
  const active = concepts.filter((c) => c.reviewStatus !== 'rejected');
  const prereqs = dependencies.filter((d) => d.relation === 'prerequisite' && d.status === 'active').map((d) => ({ from: d.fromConceptId, to: d.toConceptId }));
  const counts = dependentCounts(active.map((c) => c.id), prereqs);
  const max = Math.max(0, ...counts.values());
  return active
    .map((concept) => ({
      concept,
      dependents: counts.get(concept.id) ?? 0,
      priority: computePriority({
        examRelevance: concept.examRelevance,
        dependentCount: counts.get(concept.id) ?? 0,
        maxDependentCount: max,
        objectiveCount: concept.learningObjectives.length,
        complexity: concept.complexity,
        selfConfidence,
      }),
    }))
    .sort((a, b) => b.priority.score - a.priority.score || a.concept.title.localeCompare(b.concept.title));
}

/** Prerequisite-aware study order; falls back to title order if the graph is inconsistent. */
export function studyOrder(concepts: Concept[], dependencies: ConceptDependency[], ranked: RankedConcept[]): Concept[] {
  const active = concepts.filter((c) => c.reviewStatus !== 'rejected');
  const rank = new Map(ranked.map((r, i) => [r.concept.id, i]));
  const byId = new Map(active.map((c) => [c.id, c]));
  const edges = dependencies
    .filter((d) => d.relation === 'prerequisite' && d.status === 'active' && byId.has(d.fromConceptId) && byId.has(d.toConceptId))
    .map((d) => ({ from: d.fromConceptId, to: d.toConceptId }));
  try {
    return topologicalOrder(
      active.map((c) => c.id),
      edges,
      (a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0),
    ).map((id) => byId.get(id)!);
  } catch {
    return [...active].sort((a, b) => a.title.localeCompare(b.title));
  }
}
