// Jest 30 with jest-preset-angular (one project for the skeleton). Specs sit next
// to the code under apps/ and libs/; run all with `yarn test`.
import { cpuWorkers } from './tools/cpu-count.mjs';

const maxWorkers = cpuWorkers(import.meta.dirname, process.env['CI'] ? 4 : undefined);

/** @type {import('jest').Config} */
export default {
  preset: 'jest-preset-angular',
  testEnvironment: 'jsdom',
  // fixed location so that CI can cache the transform results between runs (docs/ci.md); the folder is ignored by Git
  cacheDirectory: '<rootDir>/../.cache/frontend/jest',
  // Keep the existing CI cap, reduced to the container's quota where one is set.
  ...(maxWorkers === undefined ? {} : { maxWorkers }),
  setupFilesAfterEnv: ['<rootDir>/setup-jest.ts'],
  // Wall time catches hangs; setup-jest enforces case speed separately using CPU time.
  testTimeout: process.env['CI'] ? 30_000 : 5_000,
  reporters: ['default', '<rootDir>/tools/jest-cpu-reporter.mjs'],
  testPathIgnorePatterns: ['<rootDir>/e2e/', '<rootDir>/libs/project/e2e/', '<rootDir>/tmp/'],
  // Temporary tool fixtures are outside the project, including package metadata crawled by HasteMap.
  modulePathIgnorePatterns: ['<rootDir>/tmp/'],
  testMatch: ['<rootDir>/{apps,libs}/**/*.spec.ts'],
  // @jsverse/utils and @material/material-color-utilities ship ESM in .js files: transform them like the .mjs packages
  transformIgnorePatterns: ['node_modules/(?!(.*\\.mjs$|@jsverse/|@material/))'],
  moduleNameMapper: {
    '^@basic/basics$': '<rootDir>/libs/core/basics/index.ts',
    '^@basic/components$': '<rootDir>/libs/core/components/index.ts',
    '^@basic/templates/not-found$': '<rootDir>/libs/core/templates/not-found/not-found-page.ts',
    '^@basic/templates$': '<rootDir>/libs/core/templates/index.ts',
    '^@basic/features/greeting$': '<rootDir>/libs/core/features/greeting/index.ts',
    '^@basic/contexts/content/page-editor$':
      '<rootDir>/libs/core/contexts/content/admin/page-editor.routes.ts',
    '^@basic/contexts/content/editorial-editor$':
      '<rootDir>/libs/core/contexts/content/admin/editorial-editor.routes.ts',
    '^@basic/contexts/content/api$': '<rootDir>/libs/core/contexts/content/api/index.ts',
    '^@basic/contexts/content$': '<rootDir>/libs/core/contexts/content/index.ts',
    '^@basic/contexts/media$': '<rootDir>/libs/core/contexts/media/index.ts',
    '^@basic/contexts/accounts$': '<rootDir>/libs/core/contexts/accounts/index.ts',
    '^@basic/contexts/website$': '<rootDir>/libs/core/contexts/website/index.ts',
    '^@basic/contexts/website/admin/settings$':
      '<rootDir>/libs/core/contexts/website/admin/settings/index.ts',
    '^@basic/contexts/blog/cards$': '<rootDir>/libs/core/contexts/blog/cards.ts',
    '^@basic/contexts/blog/public$': '<rootDir>/libs/core/contexts/blog/public/index.ts',
    '^@basic/contexts/accounts/api$': '<rootDir>/libs/core/contexts/accounts/api/index.ts',
    '^@basic/contexts/customers/record-customer$':
      '<rootDir>/libs/core/contexts/customers/admin/record-customer.ts',
    '^@basic/contexts/customers/api$': '<rootDir>/libs/core/contexts/customers/api/index.ts',
    '^@basic/contexts/customers/api/fake$':
      '<rootDir>/libs/core/contexts/customers/api/fake/index.ts',
    '^@basic/contexts/newsletter/api$': '<rootDir>/libs/core/contexts/newsletter/api/index.ts',
    '^@basic/contexts/newsletter/api/fake$':
      '<rootDir>/libs/core/contexts/newsletter/api/fake/index.ts',
    '^@basic/contexts/newsletter/public$': '<rootDir>/libs/core/contexts/newsletter/module.ts',
    '^@basic/contexts/website/legal$': '<rootDir>/libs/core/contexts/website/legal.ts',
    '^@basic/contexts/media/uploads$': '<rootDir>/libs/core/contexts/media/uploads.ts',
    '^@basic/contexts/content/body-blocks$':
      '<rootDir>/libs/core/contexts/content/admin/blocks/body-editor/body-blocks.ts',
    '^@basic/contexts/content/publication$': '<rootDir>/libs/core/contexts/content/publication.ts',
    '^@basic/contexts/content/blocks$': '<rootDir>/libs/core/contexts/content/blocks.ts',
    '^@basic/contexts/content/list$': '<rootDir>/libs/core/contexts/content/list.ts',
    '^@basic/contexts/content/editor$': '<rootDir>/libs/core/contexts/content/editor.ts',
    '^@basic/contexts/accounts/forms$': '<rootDir>/libs/core/contexts/accounts/forms.ts',
    '^@basic/contexts/accounts/session$': '<rootDir>/libs/core/contexts/accounts/session.ts',
    '^@basic/contexts/website/palette$': '<rootDir>/libs/core/contexts/website/palette.ts',
    '^@basic/contexts/blog/metadata$': '<rootDir>/libs/core/contexts/blog/metadata.ts',
    '^@basic/contexts/blog/api$': '<rootDir>/libs/core/contexts/blog/api/index.ts',
    '^@basic/contexts/content/list-data$': '<rootDir>/libs/core/contexts/content/list-data.ts',
    '^@basic/contexts/accounts/confirmation$':
      '<rootDir>/libs/core/contexts/accounts/confirmation.ts',
    '^@basic/contexts/comments$': '<rootDir>/libs/core/contexts/comments/index.ts',
    '^@basic/contexts/comments/api$': '<rootDir>/libs/core/contexts/comments/api/index.ts',
    '^@basic/contexts/comments/api/fake$':
      '<rootDir>/libs/core/contexts/comments/api/fake/index.ts',
    '^@basic/contexts/comments/kpi$': '<rootDir>/libs/core/contexts/comments/admin/comment-kpis.ts',
    '^@basic/contexts/contact$': '<rootDir>/libs/core/contexts/contact/index.ts',
    '^@basic/contexts/contact/api$': '<rootDir>/libs/core/contexts/contact/api/index.ts',
    '^@basic/contexts/contact/api/fake$': '<rootDir>/libs/core/contexts/contact/api/fake/index.ts',
    '^@basic/contexts/contact/texts$': '<rootDir>/libs/core/contexts/contact/contact-texts.ts',
    '^@basic/contexts/customers$': '<rootDir>/libs/core/contexts/customers/index.ts',
    '^@basic/contexts/email$': '<rootDir>/libs/core/contexts/email/index.ts',
    '^@basic/contexts/newsletter$': '<rootDir>/libs/core/contexts/newsletter/index.ts',
    '^@basic/contexts/newsletter/inspector$':
      '<rootDir>/libs/core/contexts/newsletter/campaign-inspector.ts',
    '^@basic/contexts/statistics$': '<rootDir>/libs/core/contexts/statistics/index.ts',
    '^@basic/contexts/statistics/api$': '<rootDir>/libs/core/contexts/statistics/api/index.ts',
    '^@basic/contexts/accounts/admin/auth/login$':
      '<rootDir>/libs/core/contexts/accounts/admin/auth/admin-login.ts',
    '^@basic/contexts/accounts/admin/auth/set-password$':
      '<rootDir>/libs/core/contexts/accounts/admin/auth/admin-set-password.ts',
    '^@basic/contexts/accounts/admin/auth/forgot-password$':
      '<rootDir>/libs/core/contexts/accounts/admin/auth/admin-forgot-password.ts',
    '^@basic/contexts/accounts/admin/auth/email-confirm$':
      '<rootDir>/libs/core/contexts/accounts/admin/auth/admin-email-confirm/admin-email-confirm.ts',
    '^@basic/contexts/accounts/shared$': '<rootDir>/libs/core/contexts/accounts/shared/index.ts',
    '^@basic/contexts/accounts/admin/auth$':
      '<rootDir>/libs/core/contexts/accounts/admin/auth/index.ts',
    '^@basic/features/admin-dashboard$': '<rootDir>/libs/core/features/admin-dashboard/index.ts',
    '^@basic/contexts/website/admin/operator$':
      '<rootDir>/libs/core/contexts/website/admin/operator/index.ts',
    '^@basic/contexts/content/admin/navigation$':
      '<rootDir>/libs/core/contexts/content/admin/navigation/index.ts',
    '^@basic/contexts/content/admin/structure$':
      '<rootDir>/libs/core/contexts/content/admin/structure/index.ts',
    '^@basic/contexts/blog/admin/blog$': '<rootDir>/libs/core/contexts/blog/admin/blog/index.ts',
    '^@basic/contexts/content/admin/page-list$':
      '<rootDir>/libs/core/contexts/content/admin/page-list/index.ts',
    '^@basic/contexts/content/admin/content$':
      '<rootDir>/libs/core/contexts/content/admin/content/index.ts',
    '^@basic/contexts/content/admin/content-editor$':
      '<rootDir>/libs/core/contexts/content/admin/content-editor/index.ts',
    '^@basic/contexts/website/admin/legal$':
      '<rootDir>/libs/core/contexts/website/admin/legal/index.ts',
    '^@basic/features/admin-modules$': '<rootDir>/libs/core/features/admin-modules/index.ts',
    '^@basic/contexts/accounts/admin/profile$':
      '<rootDir>/libs/core/contexts/accounts/admin/profile/index.ts',
    '^@basic/contexts/accounts/admin/users$':
      '<rootDir>/libs/core/contexts/accounts/admin/users/index.ts',
    '^@basic/features/admin-language$': '<rootDir>/libs/core/features/admin-language/index.ts',
    '^@basic/features/admin-layout$': '<rootDir>/libs/core/features/admin-layout/index.ts',
    '^@basic/features/admin-layout/(.*)$': '<rootDir>/libs/core/features/admin-layout/$1.ts',
    '^@basic/features/forms/(.*)$': '<rootDir>/libs/core/features/forms/$1.ts',
    '^@basic/features/load-failure$': '<rootDir>/libs/core/features/load-failure/index.ts',
    '^@basic/features/stale-build$': '<rootDir>/libs/core/features/stale-build/index.ts',
    '^@basic/contexts/website/admin/site$':
      '<rootDir>/libs/core/contexts/website/admin/site/index.ts',
    '^@basic/pages-default$': '<rootDir>/libs/core/pages-default/index.ts',
    '^@basic/pages-default/blog$': '<rootDir>/libs/core/pages-default/blog/index.ts',
    '^@basic/pages-default/blog/routes$':
      '<rootDir>/libs/core/pages-default/blog/managed-routes.ts',
    '^@basic/contexts/blog$': '<rootDir>/libs/core/contexts/blog/module.ts',
    '^@basic/pages-default/start$': '<rootDir>/libs/core/pages-default/start/index.ts',
    '^@basic/pages-default/starter-start$':
      '<rootDir>/libs/core/pages-default/starter-start/index.ts',
    '^@basic/pages-default/starter-topics$':
      '<rootDir>/libs/core/pages-default/starter-topics/starter-topic-page/starter-topic-page.ts',
    '^@basic/pages-default/starter-topics/reading$':
      '<rootDir>/libs/core/pages-default/starter-topics/topic.ts',
    '^@basic/pages-default/legal$': '<rootDir>/libs/core/pages-default/legal/index.ts',
    '^@basic/pages-default/styleguide$': '<rootDir>/libs/core/pages-default/styleguide/index.ts',
    '^#component-library$': '<rootDir>/libs/project/basics-generated/component-library.json',
    // the specs of the starter see no logo image and no extra icons, whatever brand.json a build-out ships (issue 1021)
    '^#handbook/(.+)$': '<rootDir>/libs/project/basics-generated/handbook-$1.json',
    '^#starter-topics/(.+)$': '<rootDir>/libs/project/basics-generated/starter-topics-$1.json',
    '^#brand$': '<rootDir>/libs/core/testing/no-brand.json',
    '^#styleguide-data$': '<rootDir>/libs/project/basics-generated/styleguide-data.json',
    '^#layout-tokens$': '<rootDir>/libs/project/basics-generated/layout-tokens.json',
    '^#theme-swatches$': '<rootDir>/libs/project/basics-generated/theme-swatches.json',
    '^@basic/i18n$': '<rootDir>/libs/core/i18n/src/index.ts',
    '^@basic/i18n/(.*)$': '<rootDir>/libs/core/i18n/$1',
    '^@basic/shells$': '<rootDir>/libs/core/templates/shells/index.ts',
    '^@basic/api$': '<rootDir>/libs/core/api/index.ts',
    '^@basic/api/fake$': '<rootDir>/libs/core/api/fake/index.ts',
    '^@project/admin$': '<rootDir>/libs/project/admin/index.ts',
    '^@project/blocks$': '<rootDir>/libs/project/blocks/index.ts',
    '^@project/i18n/(.*)$': '<rootDir>/libs/project/i18n/$1',
    '^@project/page-slugs$': '<rootDir>/libs/project/pages/page-slugs.ts',
    '^@project/pages$': '<rootDir>/libs/project/pages/index.ts',
    '^@project/shell$': '<rootDir>/libs/project/shell.ts',
    '^@project/site$': '<rootDir>/libs/project/site.ts',
  },
  transform: {
    '^.+\\.(ts|js|mjs|html|svg)$': [
      'jest-preset-angular',
      { tsconfig: '<rootDir>/tsconfig.spec.json', stringifyContentPathRegex: '\\.(html|svg)$' },
    ],
  },
};
