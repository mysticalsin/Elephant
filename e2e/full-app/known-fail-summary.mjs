// Prints the known failures on their own lines. Playwright's list summary folds an
// expected failure into the "passed" count, which hides E2E-1 and E2E-2.
export default class KnownFailSummary {
  constructor() {
    this.passed = 0;
    this.expectedFailed = [];
    this.unexpected = [];
  }

  onTestEnd(test, result) {
    const description = test.annotations.find((item) => item.type === 'fail')?.description;
    if (result.status === 'passed' && test.expectedStatus === 'passed') {
      this.passed += 1;
      return;
    }
    if (result.status === 'failed' && test.expectedStatus === 'failed') {
      const detail = result.error?.message?.split('\n')[0] ?? description ?? test.title;
      this.expectedFailed.push({ title: test.title, detail, description });
      return;
    }
    if (result.status !== 'skipped') {
      this.unexpected.push(`${test.title} (${result.status}, expected ${test.expectedStatus})`);
    }
  }

  onEnd() {
    console.log(
      `\n[e2e:full] ${this.passed} passed, ${this.expectedFailed.length} expected failed`,
    );
    for (const item of this.expectedFailed) {
      console.log(`[e2e:full] expected fail: ${item.title}`);
      if (item.description) console.log(`[e2e:full]   ${item.description}`);
      console.log(`[e2e:full]   ${item.detail}`);
    }
    for (const line of this.unexpected) console.log(`[e2e:full] unexpected: ${line}`);
  }
}
