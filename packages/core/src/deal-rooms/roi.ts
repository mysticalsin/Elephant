/**
 * Interactive ROI / TCO Calculator & CFO Business Case exporter (#16).
 * Pure domain logic — zero platform dependencies.
 */

export interface RoiInputs {
  teamSize: number;
  hourlyCostUsd: number;
  hoursSavedPerWeekPerPerson: number;
  annualSoftwareCostUsd: number;
  implementationCostUsd: number;
  adoptionRatePct?: number | undefined;
}

export interface RoiOutputs {
  annualGrossSavingsUsd: number;
  annualNetSavingsUsd: number;
  firstYearNetValueUsd: number;
  threeYearNetValueUsd: number;
  paybackMonths: number;
  threeYearRoiPct: number;
  weeklyHoursReclaimed: number;
}

export function computeRoiScenario(inputs: RoiInputs): RoiOutputs {
  const team = Math.max(1, inputs.teamSize);
  const hourly = Math.max(1, inputs.hourlyCostUsd);
  const hours = Math.max(0, inputs.hoursSavedPerWeekPerPerson);
  const annualCost = Math.max(0, inputs.annualSoftwareCostUsd);
  const implCost = Math.max(0, inputs.implementationCostUsd);
  const adoption = Math.min(100, Math.max(10, inputs.adoptionRatePct ?? 85)) / 100;

  const weeklyHoursReclaimed = Math.round(team * hours * adoption * 10) / 10;
  const annualGrossSavingsUsd = Math.round(weeklyHoursReclaimed * 48 * hourly);
  const annualNetSavingsUsd = annualGrossSavingsUsd - annualCost;
  const firstYearNetValueUsd = annualNetSavingsUsd - implCost;
  const threeYearTotalCost = annualCost * 3 + implCost;
  const threeYearNetValueUsd = annualGrossSavingsUsd * 3 - threeYearTotalCost;

  const monthlyGross = annualGrossSavingsUsd / 12;
  const firstYearCost = annualCost + implCost;
  const paybackMonths =
    monthlyGross > 0 ? Math.round((firstYearCost / monthlyGross) * 10) / 10 : 999;

  const threeYearRoiPct =
    threeYearTotalCost > 0
      ? Math.round((threeYearNetValueUsd / threeYearTotalCost) * 100)
      : annualGrossSavingsUsd > 0
        ? 999
        : 0;

  return {
    annualGrossSavingsUsd,
    annualNetSavingsUsd,
    firstYearNetValueUsd,
    threeYearNetValueUsd,
    paybackMonths,
    threeYearRoiPct,
    weeklyHoursReclaimed,
  };
}

/** Generates a clean CFO-ready Business Case Markdown/printable brief tied to matched customer proof. */
export function buildCfoBusinessCaseMarkdown(params: {
  accountName: string;
  roomTitle: string;
  scenarioName: string;
  inputs: RoiInputs;
  outputs: RoiOutputs;
  proofCitations: ReadonlyArray<{ title: string; detail: string }>;
}): string {
  const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  const lines = [
    `# Executive ROI Business Case — ${params.accountName}`,
    `**Deal Room:** ${params.roomTitle}  `,
    `**Scenario:** ${params.scenarioName}`,
    '',
    '## Financial Summary',
    `| Metric | Value |`,
    `| :--- | ---: |`,
    `| Weekly hours reclaimed | ${params.outputs.weeklyHoursReclaimed} hrs/wk |`,
    `| Annual gross productivity value | ${usd(params.outputs.annualGrossSavingsUsd)} |`,
    `| Year-1 net value (after software + onboarding) | ${usd(params.outputs.firstYearNetValueUsd)} |`,
    `| 3-year net cumulative value | ${usd(params.outputs.threeYearNetValueUsd)} |`,
    `| Payback period | ${params.outputs.paybackMonths} months |`,
    `| 3-year ROI | ${params.outputs.threeYearRoiPct}% |`,
    '',
    '## Assumptions',
    `- Team size: ${params.inputs.teamSize} people`,
    `- Loaded hourly cost: ${usd(params.inputs.hourlyCostUsd)}/hr`,
    `- Time saved per person: ${params.inputs.hoursSavedPerWeekPerPerson} hrs/week (${params.inputs.adoptionRatePct ?? 85}% conservative adoption)`,
    `- Annual investment: ${usd(params.inputs.annualSoftwareCostUsd)} + ${usd(params.inputs.implementationCostUsd)} implementation`,
  ];

  if (params.proofCitations.length > 0) {
    lines.push('', '## Verified Customer Proof Supporting This Case');
    for (const cite of params.proofCitations) {
      lines.push(`- **${cite.title}** — ${cite.detail}`);
    }
  }

  return lines.join('\n');
}
