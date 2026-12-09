import type { SkillKind } from '@vision/gtm-contract';

export interface RainSkillSeedSpec {
  id: string;
  skillId: string;
  version: string;
  category: string;
  kind: SkillKind;
  authorName: string;
  royaltyBps: number;
  channels: string[];
  personas: string[];
  industries: string[];
  regions: string[];
  languages: string[];
  allowedTools: string[];
  markdownBody: string;
  wasmB64?: string;
}

/**
 * 22 expanded Rain Playbooks covering CRO, Copywriting, Offers & Pricing,
 * AI-SEO & Schema, LinkedIn Thought Leadership, Sales Execution Workflows,
 * and Experimentation & Growth Loops.
 */
export const EXTRA_RAIN_PLAYBOOKS: readonly RainSkillSeedSpec[] = [
  // -------------------------------------------------------------------------
  // 1. CRO & Landing Pages (3)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_cro_seven_dimension',
    skillId: 'rain.cro.seven-dimension-audit',
    version: '1.0.0',
    category: 'cro_landing',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers CRO Guild',
    royaltyBps: 750,
    channels: ['landing_page', 'email'],
    personas: ['vp_marketing', 'growth_lead', 'founder', 'vp_revops'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['landings.inspect', 'memory.recall'],
    markdownBody: `# Seven-Dimension Landing Page CRO Audit

## Pre-Audit Grounding
Load the workspace Brand Context first to verify ICP language, core competitive alternatives, and active proof points before recommending copy or layout changes.

## Ordered Audit Dimensions (Highest to Lowest Impact)
1. **Value Proposition Clarity (5-Second Test)**: Can a cold buyer state what you do, for whom, and what concrete outcome changes within five seconds?
2. **Headline Specificity & Message Match**: Mirror the inbound traffic source phrasing. Pair desired outcome with the exact pain removed or timeframe achieved.
3. **CTA Hierarchy & Value Copy**: Keep one primary above-the-fold action. Replace generic labels ("Submit", "Learn More") with value-forward labels ("Book 15-Min Architecture Review", "Open Live Proof Room").
4. **Visual Scannability**: Use bold section leads, short 2-3 sentence blocks, clear whitespace, and product proof visuals that reinforce rather than compete with copy.
5. **Social Proof & Trust Placement**: Anchor customer metrics, named testimonials, and GDPR/security assurances directly beside primary CTAs.
6. **Objection Preemption**: Address price, switching effort, security review, and timeline doubts inline via tight FAQs and risk reversals.
7. **Friction Audit**: Strip non-essential navigation links on campaign landing pages, trim form fields, and verify sub-2s mobile render speed.

## Output Checklist
- Quick Wins (ship this week with zero engineering dependency)
- High-Impact Structural Changes (prioritized by ICE score)
- 2-3 Headline and CTA test hypotheses sized via the Statistical A/B Calculator`,
  },
  {
    id: 'sk_rain_cro_form_friction',
    skillId: 'rain.cro.form-friction-cutter',
    version: '1.0.0',
    category: 'cro_landing',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers CRO Guild',
    royaltyBps: 700,
    channels: ['landing_page', 'booking'],
    personas: ['vp_marketing', 'vp_revops', 'plg_lead', 'founder'],
    industries: ['saas', 'fintech', 'b2b'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es'],
    allowedTools: ['landings.inspect', 'crm.list_companies'],
    markdownBody: `# Form Friction Cutter & Lead Capture Optimizer

## Core Rule
Every additional required form field taxes conversion rate. Ask only for fields needed to route the buyer accurately and enrich everything else after submission.

## Field Elimination Checklist
1. **Work Email First**: Capture work email as the anchor identifier; infer company domain, size band, and industry through post-submit enrichment.
2. **Maximum 3-4 Visible Fields on Step 1**: Full name, work email, company (optional if inferred), and one concise context note.
3. **Multi-Step Progressive Disclosure**: When enterprise routing requires seat count or compliance region, place qualifying selectors on Step 2 after initial email capture or inside the Elephant Booking confirmation flow.
4. **Eliminate Phone Number Gates**: Never make phone number mandatory on top-of-funnel demo or proof-room forms unless immediate callback SLA is guaranteed under 5 minutes.
5. **Inline Validation & Honest Errors**: Validate gently on blur, never wipe typed values on submit failure, and state exact next steps under the submit button ("Replies in under 2 business hours; zero spam").

## Guardrails
- Keep plain-text privacy notice and GDPR consent copy visible beside the submit button.
- Measure form start-to-submit drop-off per field before altering qualification rules.`,
  },
  {
    id: 'sk_rain_cro_proof_proximity',
    skillId: 'rain.cro.proof-proximity',
    version: '1.0.0',
    category: 'cro_landing',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers CRO Guild',
    royaltyBps: 650,
    channels: ['landing_page', 'email'],
    personas: ['vp_marketing', 'cro', 'founder'],
    industries: ['fintech', 'insurtech', 'saas', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['landings.inspect', 'memory.recall'],
    markdownBody: `# Proof Proximity & Trust Architecture Playbook

## Core Thesis
Isolated logo strips at the bottom of a page rarely convert skeptical enterprise buyers. Place the exact proof artifact that neutralizes a buyer's current doubt within 120 pixels of the claim or CTA.

## Proof-to-Doubt Mapping
| Buyer Doubt | Required Nearby Proof | Placement Rule |
|---|---|---|
| "Will this work for teams like ours?" | Named customer quote with role, segment, and exact timeframe | Directly under hero CTA and pricing tier cards |
| "Will Legal or InfoSec block this?" | Tenant isolation summary, SHA-256 approval provenance, GDPR erasure guarantee | Adjacent to demo/booking button and procurement FAQ |
| "Are these numbers real?" | Specific before/after operational metric with clear scope and cohort size | Inline beside every ROI headline |

## Guardrails
- Never invent customer counts, fake star ratings, or unverified percentages.
- Every proof metric must trace back to an approved entry in the workspace Brand Context.`,
  },

  // -------------------------------------------------------------------------
  // 2. Copywriting & Editing (3)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_copy_seven_sweeps',
    skillId: 'rain.copy.seven-sweeps-editor',
    version: '1.0.0',
    category: 'copywriting',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Copy Lab',
    royaltyBps: 800,
    channels: ['landing_page', 'email', 'linkedin'],
    personas: ['founder', 'vp_marketing', 'cro', 'head_of_content'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es', 'pt'],
    allowedTools: ['outreach.draft', 'memory.recall'],
    markdownBody: `# Seven-Sweeps Conversion Copy Editor

## Mode Selection First
- **Point Edit**: User asks to tighten one headline or sentence -> edit only that line and explain why.
- **Full Seven Sweeps**: High-stakes landing pages, launch emails, and executive proposals.

## Sequential Editing Passes
1. **Sweep 1 (Clarity)**: Enforce one core idea per section and "you"-focused framing. Remove buried clauses and internal jargon.
2. **Sweep 2 (Voice & Tone)**: Match the workspace Brand Context voice consistently. Eliminate abrupt shifts from peer-founder tone to stiff corporate boilerplate.
3. **Sweep 3 (So What)**: Challenge every feature claim with "so what does that change for the buyer?" Bridge every capability to a measurable business result.
4. **Sweep 4 (Prove It)**: Flag unsupported superlatives ("best", "leading", "trusted by thousands") and attach concrete evidence or soften to verifiable facts.
5. **Sweep 5 (Specificity)**: Replace vague verbs ("optimize", "enhance", "streamline") with exact mechanisms, numbers, and timeframes.
6. **Sweep 6 (Buyer Stakes)**: Make the cost of the current painful workflow concrete without resorting to melodrama or hype.
7. **Sweep 7 (Zero Risk)**: Audit the 5 lines around every CTA for hidden friction, missing trust cues, or unclear next steps.

## Loop-Back Rule
After completing Sweep 7, run a final pass verifying Clarity and Brand Voice were not diluted by later additions.`,
  },
  {
    id: 'sk_rain_copy_three_question',
    skillId: 'rain.copy.three-question-gate',
    version: '1.0.0',
    category: 'copywriting',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Copy Lab',
    royaltyBps: 700,
    channels: ['email', 'linkedin', 'landing_page'],
    personas: ['founder', 'vp_sales', 'vp_marketing', 'cro'],
    industries: ['saas', 'fintech', 'b2b'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es', 'pt'],
    allowedTools: ['outreach.draft'],
    markdownBody: `# Three-Question Pre-Ship Copy Gate

## Mandate
Before any landing hero, cold sequence opener, or sales one-pager goes live, score it pass/fail against three brutal buyer questions:

1. **Question 1: Why should I read sentence two?**
   - Does the opening line mirror a real buyer symptom, public trigger, or costly operational bottleneck?
   - Fail if the opener talks about our company history, funding, or vague industry trends.

2. **Question 2: Why is this concretely different from what I do today?**
   - Does the copy contrast our mechanism against the buyer's real status-quo alternative (spreadsheets, legacy sequencers, manual reviews)?
   - Fail if swapping a competitor's name into the paragraph leaves every sentence still plausible.

3. **Question 3: What is the smallest safe step I can take right now?**
   - Is there exactly one low-friction action with transparent expectations (e.g., 15-minute Elephant Booking slot or private proof room link)?
   - Fail if multiple competing CTAs or high-commitment forms create decision paralysis.

## Ship Criterion
All three gates must pass. Any single failure triggers a targeted rewrite before approval.`,
  },
  {
    id: 'sk_rain_copy_ai_sanitizer',
    skillId: 'rain.copy.ai-tell-sanitizer',
    version: '1.0.0',
    category: 'copywriting',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Copy Lab',
    royaltyBps: 850,
    channels: ['email', 'linkedin', 'landing_page'],
    personas: ['vp_sales', 'vp_marketing', 'founder', 'cro'],
    industries: ['fintech', 'saas', 'enterprise_software', 'b2b'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es', 'pt'],
    allowedTools: ['outreach.draft'],
    markdownBody: `# AI-Tell Sanitizer & Human-Voice Guardrail

## Zero-Tolerance Syntactic Tells
Strip and rewrite every instance of these machine-generated patterns before human approval:
1. **Contrast Reveals**: Never write "It is not X, it is Y" or "Not because X. Because Y." State the real claim directly with its proof.
2. **Triplet Negation Lists**: Never write "No X, no Y, no Z." Describe what the workflow actually does instead.
3. **Em Dashes**: Never use em dashes in emails, social posts, or UI copy. Split into clean sentences, colons, or parentheses.
4. **Trailing Restatements**: End sentences on the concrete claim; cut participial pile-ons (", ensuring seamless alignment across your organization").
5. **Self-Answered Questions**: Cut theatrical reveals ("The result? 3x faster." or "The best part: it scales.").
6. **Banned Stock Vocabulary**: Eliminate "delve", "tapestry", "game-changing", "revolutionary", "synergy", "leverage", "unlock the power of", "I hope this email finds you well", and "cutting-edge".

## Fact-Replacement Table
- Instead of "seamless onboarding" -> state exact setup steps and elapsed days.
- Instead of "robust security" -> cite tenant isolation, SHA-256 approval hashes, and GDPR erasure controls.
- Instead of "innovative AI" -> describe the exact deterministic check or verified output delivered.

## Final Check
Read the message aloud at normal speaking speed. If a peer founder would never say a phrase over coffee, cut it.`,
  },

  // -------------------------------------------------------------------------
  // 3. Offers & Pricing (3)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_offers_value_equation',
    skillId: 'rain.offers.value-equation-builder',
    version: '1.0.0',
    category: 'offers_pricing',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Pricing Desk',
    royaltyBps: 850,
    channels: ['landing_page', 'email', 'proposal'],
    personas: ['founder', 'cro', 'vp_sales', 'vp_marketing'],
    industries: ['saas', 'fintech', 'enterprise_software', 'services'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['crm.query_pipeline', 'memory.recall'],
    markdownBody: `# Four-Lever Value Equation Offer Builder

## Core Principle
Most copy problems are weak-offer problems in disguise. Diagnose and strengthen the underlying offer across all four value levers before rewriting headlines or cutting prices.

## The Four Value Levers
1. **Dream Outcome (Maximize)**: Anchor the core deliverable to the executive buyer's highest-priority quarterly metric (qualified pipeline, faster InfoSec clearance, net revenue retention).
2. **Perceived Likelihood (Maximize)**: Raise conviction through named peer evidence, verifiable pilot milestones, and transparent delivery methodology.
3. **Time Delay (Minimize)**: Design a concrete Day-7 or Day-14 first win (e.g., live calibrated ICP fit scorecard + first 10 cited outreach drafts ready for approval).
4. **Buyer Effort & Sacrifice (Minimize)**: Ship pre-configured Rain Playbooks, pre-written GDPR DPA packs, and guided onboarding so the buyer's RevOps team avoids weeks of setup.

## Complete 6-Part Offer Anatomy
1. Core Deliverable (plain-language scope)
2. Additive Enablement Stack (playbooks, proof templates, architecture review without inflated fake dollar tags)
3. Honest Risk-Reversal Checkpoint
4. Real Operational Capacity Window (never fake countdown timers)
5. Memorable Plain-English Offer Name
6. Clean Payment & Expansion Terms (avoid acquisition discounting that attracts high-churn accounts)`,
  },
  {
    id: 'sk_rain_offers_guarantee',
    skillId: 'rain.offers.guarantee-architect',
    version: '1.0.0',
    category: 'offers_pricing',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Pricing Desk',
    royaltyBps: 750,
    channels: ['proposal', 'landing_page'],
    personas: ['founder', 'cro', 'cfo', 'vp_sales'],
    industries: ['saas', 'enterprise_software', 'fintech', 'services'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['crm.query_pipeline'],
    markdownBody: `# Enterprise Guarantee & Risk-Reversal Architect

## Purpose
Remove champion career risk and CFO downside anxiety without exposing gross margin to unbounded refund liability or course-style hype.

## Four B2B Risk-Reversal Structures
1. **Milestone-Gated Pilot Opt-Out**: 30-day structured rollout with explicit Day-15 and Day-30 exit criteria tied to agreed operational deliverables (e.g., DNS verified, playbooks live, approval queue active).
2. **Conditional Implementation SLA**: Commit to concrete setup turnaround (e.g., live workspace, CRM sync, and DPA review completed within 10 business days or onboarding fee credited).
3. **Service-Credit Performance Floor**: When uptime or support response SLA misses contractual targets, issue automated service credits rather than ad-hoc renewal fights.
4. **Transparent Evaluation Sandbox**: Let InfoSec and RevOps inspect live audit hashes, tenant isolation, and sample routing before annual commitment.

## Hard Guardrails
- Never promise "100% guaranteed revenue doubling" or outcomes outside shared execution control.
- Pair every conditional guarantee with clear mutual buyer obligations (timely data access, weekly review attendance).`,
  },
  {
    id: 'sk_rain_pricing_gbb',
    skillId: 'rain.pricing.good-better-best',
    version: '1.0.0',
    category: 'offers_pricing',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Pricing Desk',
    royaltyBps: 850,
    channels: ['landing_page', 'proposal'],
    personas: ['founder', 'cro', 'cfo', 'vp_revops'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['crm.query_pipeline', 'memory.recall'],
    markdownBody: `# Good-Better-Best Tier Packaging & Value Metric Playbook

## The Three Pricing Axes
1. **Value Metric**: Charge on a clear unit that scales naturally with customer value (active seats, workspaces, or governed outbound volume). Ask: when the buyer uses more of this metric, do they capture proportionally more value?
2. **Tier Packaging (Good / Better / Best)**:
   - **Good (Growth)**: Core CRM, verified Rain Playbooks, human-approved outbox, and Elephant Booking for small founder-led teams.
   - **Better (Scale - Recommended Anchor)**: Full multi-channel workflows, personalized proof rooms, statistical A/B experimentation, Rain Advisory Council, and priority support.
   - **Best (Enterprise Sovereign - 2x to 3x Better)**: Dedicated tenant governance, custom SSO/SCIM, bespoke DPA/security pack, custom Rain Playbook licensing, and executive RevOps SLA.
3. **Price Point Discipline**: Price between the buyer's next-best alternative and documented economic value. Avoid low-anchor "$9 traps" that attract high-churn accounts and cap enterprise credibility.

## Packaging Audit Rules
- Make differences between tiers scannable in 10 seconds (max 5-7 distinguishing rows).
- Visually highlight the recommended middle tier and state clearly who each tier is built for.
- Reserve discounts exclusively for annual prepayment or multi-year expansion commitments.`,
  },

  // -------------------------------------------------------------------------
  // 4. AI-SEO & Schema (3)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_seo_geo_blocks',
    skillId: 'rain.seo.geo-answer-blocks',
    version: '1.0.0',
    category: 'ai_seo',
    kind: 'declarative_markdown',
    authorName: 'Elephant Search Guild',
    royaltyBps: 750,
    channels: ['landing_page', 'content'],
    personas: ['vp_marketing', 'head_of_content', 'growth_lead', 'founder'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['landings.inspect', 'memory.recall'],
    markdownBody: `# Generative Engine Optimization (GEO) Answer Blocks

## Core Thesis
Traditional search ranks pages; AI answer engines extract and cite self-contained factual passages. Write people-first pages structured so both human buyers and retrieval engines extract accurate answers cleanly.

## Extractable Content Patterns
1. **40-60 Word Direct Definition Blocks**: Place an authoritative, jargon-free answer directly beneath each H2 question heading before expanding into nuance.
2. **Query Fan-Out Coverage**: Map the 6-8 adjacent questions enterprise buyers ask (security, GDPR residency, pricing metric, onboarding time, CRM integration, competitive comparison) with one canonical owning page per topic family.
3. **Structured Comparison Tables**: Present objective side-by-side capability matrices with clear factual dates and transparent scope boundaries.
4. **Attributed Proof & Freshness Dates**: Include visible "Last verified" dates, concrete operational metrics, and primary documentation links.
5. **Multi-Index Hygiene**: Confirm canonical pages are indexed cleanly across Google, Bing, and Brave search indexes, not just one crawler.

## Guardrails
- Never publish separate hidden "AI-only" doorway pages or keyword-stuffed fluff.
- Keep pricing, security limits, and feature claims consistent across homepage, docs, and proof rooms so AI summaries never hallucinate outdated tiers.`,
  },
  {
    id: 'sk_rain_seo_jsonld',
    skillId: 'rain.seo.jsonld-schema-pack',
    version: '1.0.0',
    category: 'ai_seo',
    kind: 'declarative_markdown',
    authorName: 'Elephant Search Guild',
    royaltyBps: 700,
    channels: ['landing_page', 'content'],
    personas: ['growth_lead', 'vp_marketing', 'web_engineer'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['landings.inspect'],
    markdownBody: `# JSON-LD Structured Data Schema Pack

## Core Principles
1. **Accuracy First**: Every JSON-LD property must reflect visible content on the live rendered page. Never mark up hidden claims or unverified reviews.
2. **Unified \`@graph\` Container**: Emit a single valid \`application/ld+json\` block combining interconnected entities with stable \`@id\` references.

## Priority B2B SaaS Entity Graph
- **Organization**: \`name\`, \`url\`, \`logo\`, \`sameAs\` (official LinkedIn, GitHub, press profiles), and \`contactPoint\`.
- **WebSite**: Canonical \`name\` and \`url\` tied via \`publisher\` to the Organization \`@id\`.
- **SoftwareApplication**: \`name\`, \`applicationCategory: "BusinessApplication"\`, \`operatingSystem: "Web"\`, and honest \`offers\` matching visible pricing tiers.
- **BreadcrumbList**: Explicit hierarchical navigation positions on docs, comparisons, and playbook pages.
- **Article / TechArticle**: \`headline\`, \`datePublished\`, \`dateModified\`, named \`author\`, and \`publisher\` on thought-leadership and technical explainers.

## Eligibility Hygiene
- Validate every emitted JSON-LD block against strict JSON parsing and rich-result eligibility checks before shipping.
- Do not promise retired rich-result widgets (such as legacy FAQ or HowTo visual accordions) while still keeping semantic markup clean where helpful for machine extraction.`,
  },
  {
    id: 'sk_rain_seo_llms_txt',
    skillId: 'rain.seo.llms-txt-dossier',
    version: '1.0.0',
    category: 'ai_seo',
    kind: 'declarative_markdown',
    authorName: 'Elephant Search Guild',
    royaltyBps: 700,
    channels: ['landing_page', 'content'],
    personas: ['vp_marketing', 'founder', 'solutions_architect'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en'],
    allowedTools: ['landings.inspect', 'memory.recall'],
    markdownBody: `# Machine-Readable llms.txt & Agent Discovery Dossier

## Purpose
Publish a concise, canonical \`/llms.txt\` index and clean Markdown documentation endpoints so buyer research agents accurately understand your product category, security posture, pricing model, and ICP fit.

## Required \`/llms.txt\` Structure
1. **H1 Brand Title & One-Sentence Summary**: Exact category shelf, target enterprise buyer, and core architectural differentiator drawn from workspace Brand Context.
2. **Core Product Links**: Direct canonical URLs with 1-line factual descriptions for Platform Overview, Security & GDPR Trust Center, Pricing & Packaging, and Integration Docs.
3. **Explicit Fit & Non-Fit Scope**: State clearly who the platform serves (regulated B2B/FinTech GTM teams) and who it does not serve (unsupervised bulk spam).
4. **Canonical Security & Compliance Facts**: Tenant isolation model, audit hash provenance, data residency, and GDPR erasure workflow.

## Crawler & Bot Verification Checklist
- Verify \`robots.txt\` permits intentional search/research crawlers on public marketing and docs routes while keeping private tenant workspaces strictly disallowed.
- Serve clean semantic HTML without requiring complex client-side interactions to read headline claims or pricing tables.`,
  },

  // -------------------------------------------------------------------------
  // 5. LinkedIn Content & Thought Leadership (3)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_li_twenty_hooks',
    skillId: 'rain.linkedin.twenty-hook-formulas',
    version: '1.0.0',
    category: 'linkedin_content',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Social Guild',
    royaltyBps: 800,
    channels: ['linkedin'],
    personas: ['founder', 'cro', 'vp_sales', 'vp_marketing'],
    industries: ['saas', 'fintech', 'enterprise_software', 'b2b'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es', 'pt'],
    allowedTools: ['outreach.draft', 'memory.recall'],
    markdownBody: `# Twenty LinkedIn Hook Formulas for B2B Founders

## Core Rule
The opening two lines before the "see more" fold earn the click. Fill every hook with a real number, concrete field lesson, or verified observation from your workspace. Zero broetry, zero engagement bait ("Agree?"), zero em dashes.

## 20 Proven B2B Hook Patterns
**Empirical & Data Hooks (1-5)**
1. "We audited [N] enterprise outbound sequences last quarter. One pattern drove [X%] of booked CFO meetings:"
2. "Cutting our demo form from [N] fields to [M] lifted qualified bookings by [X%] in [T] weeks."
3. "The real reason [role] ignores cold emails has nothing to do with subject lines:"
4. "[X%] of our stalled enterprise deals broke at the exact same procurement step:"
5. "Here is the exact math behind why [common GTM metric] misleads Series B RevOps teams:"

**Field Story Hooks (6-10)**
6. "Last Tuesday a FinTech CISO killed a 6-figure vendor deal in 4 minutes. Here is why:"
7. "We almost shipped [tactic] until our pre-launch audit caught a fatal flaw:"
8. "Two years ago our outbound relied on [old approach]. Today every touch follows 3 rules:"
9. "A prospect replied with 11 words that forced us to rewrite our entire pricing page:"
10. "What actually happened when we turned off open tracking across every outbound mailbox:"

**Contrarian & Reframing Hooks (11-15)**
11. "Unpopular RevOps view: [popular practice] quietly destroys your best accounts."
12. "Stop asking prospects for 30 minutes before proving you read their last quarter."
13. "Higher outbound volume is usually the most expensive way to fix a positioning gap."
14. "Your champion does not need a 24-slide deck. They need a 1-page memo their CFO trusts."
15. "Discounting to close Q4 pipeline costs twice as much in Year-2 churn."

**Playbook & Framework Hooks (16-20)**
16. "How we prepare for an enterprise discovery call in 12 minutes (10-point checklist):"
17. "The 4-line email structure our EMEA enterprise reps use for C-suite replies:"
18. "Before running any landing page A/B test, check these 3 sample-size numbers:"
19. "3 signals that tell us an enterprise account is ready for outreach this week:"
20. "Our internal pre-send checklist for human-approved B2B outreach in the EU:"`,
  },
  {
    id: 'sk_rain_li_story_bank',
    skillId: 'rain.linkedin.story-bank-interviewer',
    version: '1.0.0',
    category: 'linkedin_content',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Social Guild',
    royaltyBps: 750,
    channels: ['linkedin'],
    personas: ['founder', 'cro', 'vp_sales', 'head_of_content'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['memory.recall', 'crm.list_companies'],
    markdownBody: `# Executive Story-Bank Interviewer Playbook

## Core Thesis
Generic thought leadership dies in the feed because it recycles textbook advice. Mine real weekly founder and AE experiences into a structured Story Bank of authentic, non-confidential narratives.

## 5-Minute Weekly Story Extraction Interview
Ask the founder or revenue leader these 5 targeted prompts every Friday:
1. **The Friction Moment**: "What buyer objection or deal stall surprised you most this week, and how did you handle it?"
2. **The Product Insight**: "What workflow detail made a prospect lean forward during a live walkthrough?"
3. **The Honest Mistake**: "What assumption did we test this month that turned out wrong, and what did the data show?"
4. **The Internal Debate**: "What hard trade-off did leadership debate (pricing, scope, security, positioning), and which side won?"
5. **The Verbatim Quote**: "What exact phrase did a buyer use to describe their problem (anonymized safely)?"

## Story-to-Post Structuring Rules
- Open directly inside the concrete scene (day, context, stakes).
- Name the exact tension and operational mechanism.
- Close with one transferable takeaway for peers in your ICP.
- Strip all confidential customer names, private figures, or unapproved PII before publishing.`,
  },
  {
    id: 'sk_rain_li_engager_icp',
    skillId: 'rain.linkedin.engager-to-icp',
    version: '1.0.0',
    category: 'linkedin_content',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Social Guild',
    royaltyBps: 800,
    channels: ['linkedin', 'email'],
    personas: ['vp_sales', 'cro', 'vp_revops', 'founder'],
    industries: ['saas', 'fintech', 'insurtech'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es', 'pt'],
    allowedTools: ['prospecting.score', 'outreach.draft', 'crm.list_companies'],
    markdownBody: `# LinkedIn Engager-to-ICP Conversion Workflow

## Objective
Turn thoughtful comments, poll votes, and profile visits on founder content into warm, human-approved pipeline without creepy instant pitch-slapping.

## 4-Step Qualification & Handoff Protocol
1. **Score Against Tri-State ICP Fit**: Evaluate every engager on role seniority, company band, industry match, and EMEA/NA region. Ignore non-ICP engagement pods or vendor bots.
2. **Public Value Reply First**: Reply publicly to their comment within 2 hours with a substantive follow-up thought or clarifying question.
3. **Context-Anchored Warm Note (24-48 Hours Later)**: For accounts scoring >= 75, queue an assisted-manual LinkedIn DM or short email referencing their exact comment plus one relevant resource (proof room, checklist, or brief teardown).
4. **Soft Next Step**: Ask a single low-friction question ("Would it be useful if I shared the 1-page audit template we used here?") before offering an Elephant Booking link.

## Hard Safety Guardrails
- Never auto-DM every liker with a copy-paste calendar link.
- Respect daily LinkedIn pacing limits and human-approval gates on every queued note.`,
  },

  // -------------------------------------------------------------------------
  // 6. Sales Execution Workflows (5)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_sales_bant_meddic',
    skillId: 'rain.sales.bant-meddic-qualifier',
    version: '1.0.0',
    category: 'sales_workflows',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Enterprise Desk',
    royaltyBps: 900,
    channels: ['email', 'meeting'],
    personas: ['vp_sales', 'head_of_enterprise_sales', 'cro', 'ae'],
    industries: ['fintech', 'enterprise_software', 'saas'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['crm.query_pipeline', 'memory.recall'],
    markdownBody: `# Hybrid BANT + MEDDPICC Enterprise Deal Qualifier

## Stage-Adaptive Qualification
- **Discovery (First 15 Minutes - Rapid BANT Triage)**: Confirm active Need, target Timeline window, stakeholder Authority map, and rough Budget ownership before investing custom engineering time.
- **Pipeline Progression (SQL to Proposal - Full MEDDPICC Scorecard)**:
  1. **Metrics**: Quantified buyer baseline and agreed economic target (e.g., cut security review time by 50%, lift executive meeting conversion).
  2. **Economic Buyer**: Named executive holding final budget signature and direct confirmation of their success criteria.
  3. **Decision Criteria**: Ranked technical, commercial, and GDPR/InfoSec requirements.
  4. **Decision Process**: Reverse-engineered calendar from target go-live back through InfoSec, Legal, DPA, and Procurement signoff.
  5. **Paper Process**: Exact MSA/DPA redline owner and contract execution sequence (ready for Elephant Sign).
  6. **Identify Pain**: Executive-acknowledged cost of doing nothing this quarter.
  7. **Champion**: Internal sponsor who has power, actively sells internally when you are not in the room, and shares political feedback.
  8. **Competition**: Named incumbent, internal build option, or status-quo inertia.

## Deal Health Gate
Any opportunity above EUR 50,000 missing an Economic Buyer or Paper Process owner at Proposal stage is flagged as At-Risk for Rain Advisory Council review.`,
  },
  {
    id: 'sk_rain_sales_five_touch',
    skillId: 'rain.sales.five-touch-cold-sequence',
    version: '1.0.0',
    category: 'sales_workflows',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Enterprise Desk',
    royaltyBps: 850,
    channels: ['email', 'linkedin'],
    personas: ['vp_sales', 'vp_revops', 'cro', 'sdr_lead'],
    industries: ['fintech', 'insurtech', 'saas', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr', 'es', 'pt'],
    allowedTools: ['outreach.draft', 'prospecting.observations'],
    markdownBody: `# Five-Touch Multi-Channel Executive Sequence

## Core Architecture (18-Day Governed Cadence)
Every touch adds a genuinely new angle or piece of evidence. Never write "just bumping this" or "checking in". Any reply on any channel halts all remaining touches automatically.

1. **Touch 1 (Day 1 - Email, <= 95 words)**: Cited public trigger -> tied buyer bottleneck -> single peer proof line -> low-friction interest question. Lowercase 2-4 word internal-style subject.
2. **Touch 2 (Day 4 - Assisted LinkedIn Note, <= 60 words)**: Concise peer reference to the account milestone without repeating the email verbatim.
3. **Touch 3 (Day 8 - Email Reply Thread, <= 80 words)**: New operational angle (e.g., GDPR/security signoff speed or deliverability governance) with a personalized proof-room or 1-page teardown offer.
4. **Touch 4 (Day 13 - Email, <= 75 words)**: Relevant peer benchmark or objection-buster tailored to their exact vertical and region.
5. **Touch 5 (Day 18 - Clean Breakup, <= 55 words)**: Respectful close ("Looks like timing is off for this quarter. I will close the loop here and leave our booking link if priorities shift."). Honor the breakup strictly.

## Deliverability & Compliance Rules
- Verify email status before queueing; maintain domain bounce rate below 2%.
- Disable invisible open-tracking pixels; measure real replies and booked discovery calls.
- Require explicit human approval and SHA-256 hash lock before any send.`,
  },
  {
    id: 'sk_rain_sales_meeting_prep',
    skillId: 'rain.sales.ten-section-meeting-prep',
    version: '1.0.0',
    category: 'sales_workflows',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Enterprise Desk',
    royaltyBps: 800,
    channels: ['meeting', 'email'],
    personas: ['vp_sales', 'head_of_enterprise_sales', 'cro', 'founder'],
    industries: ['fintech', 'insurtech', 'saas', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['crm.list_companies', 'prospecting.observations', 'memory.recall'],
    markdownBody: `# Ten-Section Executive Meeting Prep Dossier

## Pre-Call Standard
Generate and review this 1-page brief 24 hours before every discovery, executive alignment, or procurement review call.

## The 10 Mandatory Sections
1. **Account Snapshot**: Domain, HQ region, employee band, business model, and tri-state ICP fit score.
2. **Attendee Map**: Title, tenure, functional priorities, and likely skepticism for every invited participant.
3. **Verified Public Triggers**: 2-3 verbatim cited news items, hiring trends, or compliance launches with source URLs and dates.
4. **Hypothesized Core Pain**: Plain-language hypothesis linking public triggers to measurable operational cost.
5. **Current Stack & Competitive Alternative**: Known incumbent tools and status-quo workflow limitations.
6. **Relevant Peer Proof**: 1-2 approved proof points from workspace Brand Context matching their vertical and regulation tier.
7. **Top 5 Discovery Questions**: Ordered from strategic business metric down to technical/procurement process.
8. **Anticipated Objections & Guardrail Replies**: Pre-armed concise answers for security, GDPR, migration effort, and price.
9. **Meeting Objective & Mutual Next Step**: Exact exit criterion (e.g., technical walkthrough with CISO, champion proof room share, or scoped pilot review).
10. **Post-Call Follow-Up Plan**: 24-hour recap email + Elephant Booking link or Elephant Sign NDA/DPA pack ready to send.`,
  },
  {
    id: 'sk_rain_sales_fifteen_objections',
    skillId: 'rain.sales.fifteen-objection-matrix',
    version: '1.0.0',
    category: 'sales_workflows',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Enterprise Desk',
    royaltyBps: 900,
    channels: ['email', 'linkedin', 'meeting'],
    personas: ['vp_sales', 'cro', 'head_of_enterprise_sales', 'founder'],
    industries: ['fintech', 'insurtech', 'saas', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['inbox.reply', 'memory.recall'],
    markdownBody: `# Fifteen-Objection Enterprise Response Matrix

## Response Structure (Acknowledge -> Reframe with Evidence -> Advance)
Never argue defensively. Validate the concern in one sentence, provide one concrete verifiable proof control, and ask a calm diagnostic question.

## 15 Core Enterprise Objections Covered
**Commercial & Budget (1-4)**
1. "Too expensive right now" -> Anchor against cost of stalled deals and wasted rep research hours; offer milestone-gated pilot instead of discounting.
2. "No budget until next fiscal year" -> Separate evaluation/InfoSec clearance now from billing start date.
3. "Competitor X is cheaper" -> Contrast true total cost including deliverability risk, disconnected add-ons, and unverified AI edits.
4. "Need hard ROI proof for our CFO" -> Walk through live ROI payback math using their own ACV and meeting-conversion baseline.

**Security, Legal & GDPR (5-8)**
5. "InfoSec blocks AI tools" -> Show tenant-isolated storage, zero cross-tenant model training, and SHA-256 approval provenance.
6. "EU GDPR cold-outreach compliance risk" -> Demonstrate suppression enforcement, regional consent guardrails, and one-click erasure tombstones.
7. "Cannot allow autonomous sends to enterprise accounts" -> Clarify strict mandatory human approval lock on every message.
8. "DPA and legal review take months" -> Deliver pre-assembled security architecture dossier and standard EU DPA upfront.

**Status Quo & Timing (9-12)**
9. "We already have a CRM and sequence tool" -> Show how Elephant layers cited research, Rain playbooks, proof rooms, and booking on top cleanly.
10. "Our team has no bandwidth to migrate" -> Highlight 7-day guided rollout using pre-built Rain playbooks with zero heavy engineering lift.
11. "Check back next quarter" -> Ask what specific internal milestone changes next quarter and schedule a light 10-minute prep checkpoint.
12. "Our reps prefer writing manually" -> Emphasize Elephant preserves personal voice while cutting research and formatting prep by 70%.

**Authority & Trust (13-15)**
13. "Send me a deck" -> Share a personalized interactive proof room tailored to their company instead of a static PDF.
14. "My VP / committee needs to review" -> Co-author a 1-page executive business case directly with the champion.
15. "We tried AI outbound before and burned reply rates" -> Contrast ungrounded mass blasts against verbatim-cited, human-approved executive craft.`,
  },
  {
    id: 'sk_rain_sales_eleven_proposal',
    skillId: 'rain.sales.eleven-section-proposal',
    version: '1.0.0',
    category: 'sales_workflows',
    kind: 'declarative_markdown',
    authorName: 'Rainmakers Enterprise Desk',
    royaltyBps: 900,
    channels: ['proposal', 'email'],
    personas: ['cro', 'vp_sales', 'head_of_enterprise_sales', 'founder'],
    industries: ['fintech', 'enterprise_software', 'saas'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['crm.query_pipeline', 'sign.draft', 'memory.recall'],
    markdownBody: `# Eleven-Section Executive Proposal & Business Case

## Golden Rule
An enterprise proposal is not a brochure; it is an internal approval memo written so your champion can forward it straight to their CFO, CISO, and General Counsel without editing.

## The 11 Required Sections
1. **Executive Summary (Half Page)**: Buyer's stated strategic priority, agreed success metric, and recommended rollout phase in plain language.
2. **Documented Current-State Pain**: Verbatim problems and operational bottlenecks confirmed during discovery.
3. **Quantified Cost of Inaction**: Conservative math showing quarterly pipeline or cycle-time drag if status quo persists.
4. **Proposed Architecture & Scope**: Clear deliverables mapped directly to each buyer requirement (no irrelevant feature dumps).
5. **Security, Privacy & GDPR Assurance**: Tenant isolation, SHA-256 human-approval provenance, audit chain verification, and DPA terms.
6. **30-60-90 Day Implementation Plan**: Named buyer and Rain owners, weekly milestones, and Day-14 first-win checkpoint.
7. **Peer Evidence & Operational Benchmarks**: 1-2 relevant customer outcomes matching their industry and regulatory profile.
8. **Commercial Options (Good / Better / Best)**: 2-3 crisp package options highlighting the recommended scope and transparent value metric.
9. **ROI & Payback Sensitivity**: Conservative, base, and upside payback horizon using buyer-approved inputs.
10. **Risk-Reversal & Success Governance**: Explicit onboarding SLA, quarterly executive review cadence, and milestone guardrails.
11. **Mutual Action Plan & Signature Path**: Target signature date, legal/procurement steps, and direct Elephant Sign execution link.`,
  },

  // -------------------------------------------------------------------------
  // 7. Experimentation & Growth Loops (2)
  // -------------------------------------------------------------------------
  {
    id: 'sk_rain_growth_ab_rigor',
    skillId: 'rain.growth.ab-experiment-rigor',
    version: '1.0.0',
    category: 'growth_experiments',
    kind: 'declarative_markdown',
    authorName: 'Elephant Growth Lab',
    royaltyBps: 800,
    channels: ['landing_page', 'email', 'linkedin'],
    personas: ['vp_revops', 'growth_lead', 'vp_marketing', 'founder'],
    industries: ['saas', 'fintech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['skills.ab_calculator', 'memory.recall'],
    markdownBody: `# Statistical A/B Experiment Rigor & ICE Prioritization

## Mandatory Pre-Launch Discipline
1. **Falsifiable Hypothesis Format**: "Because [observed evidence], we believe changing [single variable] for [audience segment] will improve [primary metric] by [relative MDE %] without degrading [guardrail metrics]."
2. **ICE Backlog Scoring**: Rank every candidate experiment 1-10 on Impact, Confidence (grounded in data, not gut feel), and Ease. Compute \`ICE = (I + C + E) / 3\` and ship highest-scoring feasible tests first.
3. **Pre-Committed Sample Size**: Compute required sample per arm using the two-proportion Z-test (95% confidence, 80% statistical power, Bonferroni adjustment for multi-arm tests) via the Elephant Statistical A/B Calculator before launch.
4. **Minimum & Maximum Duration Rules**: Run at least 7 full days to smooth weekday/weekend variance; reconsider or increase MDE if required runtime exceeds 60 days.

## Anti-Peeking & Decision Rules
- Never stop a fixed-horizon experiment early because Day-3 results look positive; repeated peeking dramatically inflates false-positive rates.
- Always monitor guardrail metrics (bounce rate, unsubscribe/complaint rate, support tickets) and abort immediately only on severe guardrail harm.
- Log every concluded test (winner, loser, or inconclusive with effect interval) into the workspace Brand Context Learnings table.`,
  },
  {
    id: 'sk_rain_growth_revops_scoring',
    skillId: 'rain.growth.revops-dual-axis-scoring',
    version: '1.0.0',
    category: 'growth_experiments',
    kind: 'declarative_markdown',
    authorName: 'Elephant Growth Lab',
    royaltyBps: 850,
    channels: ['email', 'linkedin', 'landing_page'],
    personas: ['vp_revops', 'cro', 'vp_sales', 'growth_lead'],
    industries: ['saas', 'fintech', 'insurtech', 'enterprise_software'],
    regions: ['EMEA', 'NA'],
    languages: ['en', 'fr'],
    allowedTools: ['prospecting.score', 'crm.list_companies', 'crm.query_pipeline'],
    markdownBody: `# RevOps Dual-Axis Fit x Engagement Scoring & Routing

## Core Architecture
Never collapse account fit and buyer engagement into a single opaque point pile. Score leads on two orthogonal axes so Sales and Marketing share an unambiguous MQL/SQL contract:

1. **Axis A - Explicit ICP Fit (0-100, Tri-State Weight Renormalization)**:
   - Dimensions: role seniority, company employee band, regulated vertical fit, geography/language match, and public hiring/funding signals.
   - Missing attributes stay explicit \`unknown\` (50 neutral) or \`not_applicable\` (weight renormalized across scored dimensions) so sparse records are never falsely penalized.
2. **Axis B - Implicit Buying Engagement (0-100 with Decay)**:
   - High intent (+25 to +40): pricing page repeat visit, proof-room view > 60s, Elephant Booking page open, direct question reply.
   - Medium intent (+10 to +15): LinkedIn comment, case study read.
   - Negative disqualifiers (-40 to -100): personal webmail, competitor domain, opt-out, spam bounce.

## Action Routing Matrix & Speed-to-Lead SLA
- **High Fit (>=75) + High Engagement (>=60)**: Immediate AE handoff + round-robin Elephant Booking follow-up within 5 minutes (business hours) and mandatory disposition within 48 hours.
- **High Fit + Low Engagement**: Route to cited 5-touch executive outbound sequence with human approval.
- **Low Fit + High Engagement**: Route to self-serve content/proof assets without consuming enterprise AE capacity.`,
  },
];
