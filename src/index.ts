import { z } from 'zod';

export const InterestSchema = z.object({
  id: z.string(),
  label: z.string(),
  intensity: z.enum(['deep', 'moderate', 'casual']),
  knowledgeLevel: z.enum(['novice', 'intermediate', 'advanced', 'unknown']),
  approvedExampleContexts: z.array(z.string()),
  provenance: z.enum(['user', 'imported', 'inferred_unconfirmed']),
  confirmed: z.boolean(),
});
export type Interest = z.infer<typeof InterestSchema>;