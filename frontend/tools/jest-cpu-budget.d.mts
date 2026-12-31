export function installCpuBudget(
  hooks: { beforeEach: jest.Lifecycle; afterEach: jest.Lifecycle; expect: jest.Expect },
  budgetMs?: number
): void;
