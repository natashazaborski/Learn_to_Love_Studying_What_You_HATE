/**
 * SYNTHETIC LEARNING PROFILES — invented people, not real students.
 * Two deliberately different profiles let evals check that personalization
 * changes with the student while the academic concept stays the same.
 */

/** As an AI assistant might export it (Phase 02 §5, Option A). */
export const SYNTHETIC_PROFILE_MARKDOWN = `# personal_learning_profile.md (synthetic)

> Synthetic demo profile written for testing.

## Strongest interests and passions
- **Artificial intelligence**: follows how businesses adopt AI tools and the demand for GPUs and compute.
- **Entrepreneurship**: thinks about pricing, customers and launching new products.
- **Technology startups**: reads about fundraising and how startups scale.

## Casual interests
- **Gymnastics**: trained for years; understands progressive skill training.
- **Small business productivity**: likes workflow automation for small teams.

## Long-term goals
- Build a software company that helps small businesses use AI.

## Projects and activities
- Prototype: an AI scheduling assistant for a local gym.

## Topics I already understand well
- Software subscriptions and SaaS pricing.

## How I learn best
- Concrete business examples before theory.
- Short written explanations followed by a question.

## Subjects I find difficult or boring
- Macroeconomics definitions that feel abstract.

## Uncertainties to confirm
- Whether gymnastics analogies would actually help.
`;

/** A substantially different student, used to show personalization changes. */
export const CONTRASTING_PROFILE_MARKDOWN = `# personal_learning_profile.md (synthetic)

> Synthetic demo profile written for testing.

## Strongest interests and passions
- **Marine biology**: coral reefs, fish populations and ocean food webs.
- **Cooking**: recipes, ingredient substitutions and running a busy kitchen.

## Casual interests
- **Music production**: building tracks in a digital audio workstation.

## How I learn best
- Visual explanations and real-world nature examples.

## Subjects I find difficult or boring
- Economics graphs.
`;

/** Answers to the manual interview (Option B), with two skipped questions. */
export const SYNTHETIC_INTERVIEW_ANSWERS: Record<string, string> = {
  'talk-for-hours': 'Artificial intelligence, startups and gymnastics',
  research: 'How companies price software subscriptions',
  accomplish: 'Start a company that helps small businesses adopt AI',
  fascinates: '',
  projects: 'An AI scheduling assistant for a gym',
  'know-well': 'SaaS pricing; gymnastics training progressions',
  'struggle-to-enjoy': 'Macroeconomics',
  'helpful-examples': 'Business case studies with numbers',
  'become-expert': '',
  'anything-else': 'Short explanations, then a question to check I understood',
};
