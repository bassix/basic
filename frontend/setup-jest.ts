// The application is zoneless (Angular 22 default, no zone.js installed), therefore the zoneless test environment.
import { setupZonelessTestEnv } from 'jest-preset-angular/setup-env/zoneless';

import { installCpuBudget } from './tools/jest-cpu-budget.mjs';

setupZonelessTestEnv();
installCpuBudget({ beforeEach, afterEach, expect });
