# Dependency licence inventory

[backend/composer.lock](../backend/composer.lock) and [frontend/yarn.lock](../frontend/yarn.lock) pin the versions. Each package appears once per ecosystem, including development dependencies and optional binaries for other platforms. A slash between licence expressions separates declarations from different locked versions.

After installing the locked dependencies, run `node bin/check/license-inventory.mjs --write` from the repository root. Review the changes and run `bin/check/license-check.sh` to check coverage.

For missing platform binaries the table uses the licence of the package that declares the binary as an optional dependency at the same version. For fsevents and four WebAssembly dependencies the generator retains the previous inventory’s licence for specific versions only. Attribution summarises copyright lines from installed notices and falls back to authors or source headers. Author credits do not establish ownership. An unknown holder means the inspected metadata named none. Where a package is absent, its holder is unverified. Verify original notices before distribution and retain them as described in [NOTICE.md](../NOTICE.md).

| Ecosystem | Package | Licence | Attribution |
|---|---|---|---|
| Composer | api-platform/doctrine-common | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/doctrine-orm | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/documentation | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/http-cache | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/hydra | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/json-schema | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/jsonld | MIT | Holder unknown. Author credit — Kévin Dunglas, API Platform Community |
| Composer | api-platform/metadata | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/openapi | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/serializer | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/state | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/symfony | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | api-platform/validator | MIT | Copyright (c) 2015-present Kévin Dunglas |
| Composer | brianium/paratest | MIT | Copyright (c) 2013 Brian Scaturro |
| Composer | clue/ndjson-react | MIT | Copyright (c) 2016 Christian Lück |
| Composer | composer/pcre | MIT | Copyright (C) 2021 Composer |
| Composer | composer/semver | MIT | Copyright (C) 2015 Composer |
| Composer | composer/xdebug-handler | MIT | Copyright (c) 2017 Composer |
| Composer | dama/doctrine-test-bundle | MIT | Copyright (c) 2016 David Maicher |
| Composer | ddeboer/imap | MIT | Copyright (C) 2013 David de Boer |
| Composer | deptrac/deptrac | MIT | Copyright (c) 2018-2025 Open Software Consulting GmbH |
| Composer | dflydev/dot-access-data | MIT | Copyright (c) 2012 Dragonfly Development Inc. |
| Composer | doctrine/collections | MIT | Copyright (c) 2006-2013 Doctrine Project |
| Composer | doctrine/common | MIT | Copyright (c) 2006-2015 Doctrine Project |
| Composer | doctrine/dbal | MIT | Copyright (c) 2006-2018 Doctrine Project |
| Composer | doctrine/deprecations | MIT | Copyright (c) 2020-2021 Doctrine Project |
| Composer | doctrine/doctrine-bundle | MIT | Copyright (c) 2011 Fabien Potencier, Doctrine Project |
| Composer | doctrine/doctrine-migrations-bundle | MIT | Copyright (c) 2006-2013 Doctrine Project |
| Composer | doctrine/event-manager | MIT | Copyright (c) 2006-2015 Doctrine Project |
| Composer | doctrine/inflector | MIT | Copyright (c) 2006-2015 Doctrine Project |
| Composer | doctrine/instantiator | MIT | Copyright (c) 2014 Doctrine Project |
| Composer | doctrine/lexer | MIT | Copyright (c) 2006-2018 Doctrine Project |
| Composer | doctrine/migrations | MIT | Copyright (c) 2006-2018 Doctrine Project |
| Composer | doctrine/orm | MIT | Copyright (c) Doctrine Project |
| Composer | doctrine/persistence | MIT | Copyright (c) 2006-2015 Doctrine Project |
| Composer | doctrine/sql-formatter | MIT | Copyright (c) 2013 Jeremy Dorn |
| Composer | egulias/email-validator | MIT | Copyright (c) 2013-2023 Eduardo Gulias Davis |
| Composer | ergebnis/agent-detector | MIT | Copyright (c) 2026 Andreas Möller |
| Composer | evenement/evenement | MIT | Copyright (c) 2011 Igor Wiedler |
| Composer | fakerphp/faker | MIT | Copyright (c) 2011 François Zaninotto |
| Composer | fidry/cpu-core-counter | MIT | Copyright (c) 2022 Théo FIDRY |
| Composer | friendsofphp/php-cs-fixer | MIT | Copyright (c) 2012+ Fabien Potencier, Dariusz Rumiński |
| Composer | jean85/pretty-package-versions | MIT | Copyright (c) 2017 Alessandro Lai |
| Composer | jetbrains/phpstorm-stubs | Apache-2.0 | Copyright 2010-2023 JetBrains s.r.o. |
| Composer | league/commonmark | BSD-3-Clause | Copyright (c) 2014-2022, Colin O'Dell. All rights reserved. Some code based on commonmark.js (copyright 2014-2018, John MacFarlane) and commonmark-java (copyright 2015-2016, Atlassian Pty Ltd) |
| Composer | league/config | BSD-3-Clause | Copyright (c) 2022, Colin O'Dell. All rights reserved. |
| Composer | league/uri | MIT | Copyright (c) 2015 ignace nyamagana butera |
| Composer | league/uri-interfaces | MIT | Copyright (c) 2015 ignace nyamagana butera |
| Composer | monolog/monolog | MIT | Copyright (c) 2011-2020 Jordi Boggiano |
| Composer | myclabs/deep-copy | MIT | Copyright (c) 2013 My C-Sense |
| Composer | nelmio/cors-bundle | MIT | Copyright (c) 2011 Nelmio |
| Composer | nette/schema | BSD-3-Clause OR GPL-2.0-only OR GPL-3.0-only | Copyright (c) 2004, 2014 David Grudl |
| Composer | nette/utils | BSD-3-Clause OR GPL-2.0-only OR GPL-3.0-only | Copyright (c) 2004, 2014 David Grudl |
| Composer | nikic/php-parser | BSD-3-Clause | Copyright (c) 2011, Nikita Popov |
| Composer | phar-io/manifest | BSD-3-Clause | Copyright (c) 2016-2019 Arne Blankerts, Sebastian Heuer, Sebastian Bergmann, and contributors |
| Composer | phar-io/version | BSD-3-Clause | Copyright (c) 2016-2017 Arne Blankerts, Sebastian Heuer and contributors |
| Composer | phpdocumentor/graphviz | MIT | Copyright (c) 2013 Mike van Riel |
| Composer | phpdocumentor/reflection-common | MIT | Copyright (c) 2015 phpDocumentor |
| Composer | phpdocumentor/type-resolver | MIT | Copyright (c) 2010 Mike van Riel |
| Composer | phpstan/extension-installer | MIT | Copyright (c) 2019 Ondřej Mirtes |
| Composer | phpstan/phpdoc-parser | MIT | Copyright (c) 2016 Ondřej Mirtes / Copyright (c) 2025 PHPStan s.r.o. |
| Composer | phpstan/phpstan | MIT | Copyright (c) 2016 Ondřej Mirtes / Copyright (c) 2025 PHPStan s.r.o. |
| Composer | phpstan/phpstan-deprecation-rules | MIT | Copyright (c) 2016 Ondřej Mirtes / Copyright (c) 2025 PHPStan s.r.o. |
| Composer | phpstan/phpstan-doctrine | MIT | Copyright (c) 2016 Ondřej Mirtes / Copyright (c) 2025 PHPStan s.r.o. |
| Composer | phpstan/phpstan-strict-rules | MIT | Copyright (c) 2016 Ondřej Mirtes / Copyright (c) 2025 PHPStan s.r.o. |
| Composer | phpstan/phpstan-symfony | MIT | Copyright (c) 2017 Lukáš Unger / Copyright (c) 2025 PHPStan s.r.o. |
| Composer | phpunit/php-code-coverage | BSD-3-Clause | Copyright (c) 2009-2026, Sebastian Bergmann |
| Composer | phpunit/php-file-iterator | BSD-3-Clause | Copyright (c) 2009-2026, Sebastian Bergmann |
| Composer | phpunit/php-invoker | BSD-3-Clause | Copyright (c) 2011-2026, Sebastian Bergmann |
| Composer | phpunit/php-text-template | BSD-3-Clause | Copyright (c) 2009-2026, Sebastian Bergmann |
| Composer | phpunit/php-timer | BSD-3-Clause | Copyright (c) 2010-2026, Sebastian Bergmann |
| Composer | phpunit/phpunit | BSD-3-Clause | Copyright (c) 2001-2026, Sebastian Bergmann |
| Composer | psr/cache | MIT | Copyright (c) 2015 PHP Framework Interoperability Group |
| Composer | psr/clock | MIT | Copyright (c) 2017 PHP Framework Interoperability Group |
| Composer | psr/container | MIT | Copyright (c) 2013-2016 container-interop / Copyright (c) 2016 PHP Framework Interoperability Group |
| Composer | psr/event-dispatcher | MIT | Copyright (c) 2018 PHP-FIG |
| Composer | psr/http-factory | MIT | Copyright (c) 2018 PHP-FIG |
| Composer | psr/http-message | MIT | Copyright (c) 2014 PHP Framework Interoperability Group |
| Composer | psr/link | MIT | Copyright (c) 2016 PHP Framework Interoperability Group |
| Composer | psr/log | MIT | Copyright (c) 2012 PHP Framework Interoperability Group |
| Composer | react/cache | MIT | Copyright (c) 2012 Christian Lück, Cees-Jan Kiewiet, Jan Sorgalla, Chris Boden, Igor Wiedler |
| Composer | react/child-process | MIT | Copyright (c) 2012 Christian Lück, Cees-Jan Kiewiet, Jan Sorgalla, Chris Boden, Igor Wiedler |
| Composer | react/dns | MIT | Copyright (c) 2012 Christian Lück, Cees-Jan Kiewiet, Jan Sorgalla, Chris Boden, Igor Wiedler |
| Composer | react/event-loop | MIT | Copyright (c) 2012 Christian Lück, Cees-Jan Kiewiet, Jan Sorgalla, Chris Boden, Igor Wiedler |
| Composer | react/promise | MIT | Copyright (c) 2012 Jan Sorgalla, Christian Lück, Cees-Jan Kiewiet, Chris Boden |
| Composer | react/socket | MIT | Copyright (c) 2012 Christian Lück, Cees-Jan Kiewiet, Jan Sorgalla, Chris Boden, Igor Wiedler |
| Composer | react/stream | MIT | Copyright (c) 2012 Christian Lück, Cees-Jan Kiewiet, Jan Sorgalla, Chris Boden, Igor Wiedler |
| Composer | rector/rector | MIT | Copyright (c) 2017-present Tomáš Votruba |
| Composer | sebastian/cli-parser | BSD-3-Clause | Copyright (c) 2020-2026, Sebastian Bergmann |
| Composer | sebastian/comparator | BSD-3-Clause | Copyright (c) 2002-2026, Sebastian Bergmann |
| Composer | sebastian/complexity | BSD-3-Clause | Copyright (c) 2020-2026, Sebastian Bergmann |
| Composer | sebastian/diff | BSD-3-Clause | Copyright (c) 2002-2026, Sebastian Bergmann |
| Composer | sebastian/environment | BSD-3-Clause | Copyright (c) 2014-2026, Sebastian Bergmann |
| Composer | sebastian/exporter | BSD-3-Clause | Copyright (c) 2002-2026, Sebastian Bergmann |
| Composer | sebastian/file-filter | BSD-3-Clause | Copyright (c) 2026, Sebastian Bergmann |
| Composer | sebastian/git-state | BSD-3-Clause | Copyright (c) 2026, Sebastian Bergmann |
| Composer | sebastian/global-state | BSD-3-Clause | Copyright (c) 2001-2026, Sebastian Bergmann |
| Composer | sebastian/lines-of-code | BSD-3-Clause | Copyright (c) 2020-2026, Sebastian Bergmann |
| Composer | sebastian/object-enumerator | BSD-3-Clause | Copyright (c) 2016-2026, Sebastian Bergmann |
| Composer | sebastian/object-reflector | BSD-3-Clause | Copyright (c) 2017-2026, Sebastian Bergmann |
| Composer | sebastian/recursion-context | BSD-3-Clause | Copyright (c) 2002-2026, Sebastian Bergmann |
| Composer | sebastian/type | BSD-3-Clause | Copyright (c) 2019-2026, Sebastian Bergmann |
| Composer | sebastian/version | BSD-3-Clause | Copyright (c) 2013-2026, Sebastian Bergmann |
| Composer | staabm/side-effects-detector | MIT | Copyright (c) 2021 Markus Staab |
| Composer | symfony/asset | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/browser-kit | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/cache | MIT | Copyright (c) 2016-present Fabien Potencier |
| Composer | symfony/cache-contracts | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/clock | MIT | Copyright (c) 2022-present Fabien Potencier |
| Composer | symfony/config | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/console | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/css-selector | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/dependency-injection | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/deprecation-contracts | MIT | Copyright (c) 2020-present Fabien Potencier |
| Composer | symfony/doctrine-bridge | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/doctrine-messenger | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/dom-crawler | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/dotenv | MIT | Copyright (c) 2016-present Fabien Potencier |
| Composer | symfony/error-handler | MIT | Copyright (c) 2019-present Fabien Potencier |
| Composer | symfony/event-dispatcher | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/event-dispatcher-contracts | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/filesystem | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/finder | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/flex | MIT | Copyright (c) 2016-present Fabien Potencier |
| Composer | symfony/framework-bundle | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/html-sanitizer | MIT | Copyright (c) 2021-present Fabien Potencier |
| Composer | symfony/http-client | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/http-client-contracts | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/http-foundation | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/http-kernel | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/lock | MIT | Copyright (c) 2016-present Fabien Potencier |
| Composer | symfony/mailer | MIT | Copyright (c) 2019-present Fabien Potencier |
| Composer | symfony/messenger | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/mime | MIT | Copyright (c) 2010-present Fabien Potencier |
| Composer | symfony/monolog-bridge | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/monolog-bundle | MIT | Copyright (c) 2004-2019 Fabien Potencier |
| Composer | symfony/options-resolver | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/password-hasher | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/polyfill-deepclone | MIT | Copyright (c) 2026-present Fabien Potencier |
| Composer | symfony/polyfill-intl-grapheme | MIT | Copyright (c) 2015-present Fabien Potencier |
| Composer | symfony/polyfill-intl-idn | MIT | Copyright (c) 2018-present Fabien Potencier and Trevor Rowbotham |
| Composer | symfony/polyfill-intl-normalizer | MIT | Copyright (c) 2015-present Fabien Potencier |
| Composer | symfony/polyfill-mbstring | MIT | Copyright (c) 2015-present Fabien Potencier |
| Composer | symfony/polyfill-php85 | MIT | Copyright (c) 2025-present Fabien Potencier |
| Composer | symfony/polyfill-php86 | MIT | Copyright (c) 2025-present Fabien Potencier |
| Composer | symfony/polyfill-uuid | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/process | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/property-access | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/property-info | MIT | Copyright (c) 2015-present Fabien Potencier |
| Composer | symfony/rate-limiter | MIT | Copyright (c) 2016-present Fabien Potencier |
| Composer | symfony/routing | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/runtime | MIT | Copyright (c) 2021-present Fabien Potencier |
| Composer | symfony/scheduler | MIT | Copyright (c) 2023 Fabien Potencier |
| Composer | symfony/security-bundle | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/security-core | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/security-csrf | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/security-http | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/serializer | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/service-contracts | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/stopwatch | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/string | MIT | Copyright (c) 2019-present Fabien Potencier |
| Composer | symfony/translation-contracts | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/twig-bridge | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/twig-bundle | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/type-info | MIT | Copyright (c) 2024-present Fabien Potencier |
| Composer | symfony/uid | MIT | Copyright (c) 2020-present Fabien Potencier |
| Composer | symfony/validator | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/var-dumper | MIT | Copyright (c) 2014-present Fabien Potencier |
| Composer | symfony/var-exporter | MIT | Copyright (c) 2018-present Fabien Potencier |
| Composer | symfony/web-link | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | symfony/yaml | MIT | Copyright (c) 2004-present Fabien Potencier |
| Composer | twig/twig | BSD-3-Clause | Copyright (c) 2009-present by the Twig Team. |
| Composer | willdurand/negotiation | MIT | Copyright (c) William Durand |
| Composer | zenstruck/assert | MIT | Copyright (c) 2025 Kevin Bond |
| Composer | zenstruck/foundry | MIT | Copyright (c) 2026 Kevin Bond |
| npm | @alloc/quick-lru | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | @ampproject/remapping | Apache-2.0 | Holder unknown. Author credit — Justin Ridgewell |
| npm | @angular-devkit/architect | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular-devkit/core | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular-devkit/schematics | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular-eslint/builder | MIT | Copyright (c) 2020 James Henry |
| npm | @angular-eslint/bundled-angular-compiler | MIT | Copyright (c) 2020 James Henry |
| npm | @angular-eslint/eslint-plugin | MIT | Copyright (c) 2020 James Henry |
| npm | @angular-eslint/eslint-plugin-template | MIT | Copyright (c) 2020 James Henry |
| npm | @angular-eslint/schematics | MIT | Copyright (c) 2020 James Henry |
| npm | @angular-eslint/template-parser | MIT | Copyright (c) 2020 James Henry |
| npm | @angular-eslint/utils | MIT | Copyright (c) 2020 James Henry |
| npm | @angular/build | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/cdk | MIT | Copyright (c) 2026 Google LLC. |
| npm | @angular/cli | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/common | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/compiler | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/compiler-cli | MIT | Copyright Google LLC All Rights Reserved. |
| npm | @angular/core | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/forms | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/material | MIT | Copyright (c) 2026 Google LLC. |
| npm | @angular/platform-browser | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/platform-server | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/router | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @angular/ssr | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @asamuzakjp/css-color | MIT | Copyright (c) 2024 asamuzaK (Kazz) |
| npm | @axe-core/playwright | MPL-2.0 | Holder unknown (no named credit in metadata) |
| npm | @babel/code-frame | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/compat-data | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/core | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/generator | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-compilation-targets | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-globals | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-module-imports | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-module-transforms | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-plugin-utils | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-string-parser | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-validator-identifier | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helper-validator-option | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/helpers | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors / Copyright (c) 2014-present, Facebook, Inc. (ONLY ./src/helpers/regenerator* files) |
| npm | @babel/parser | MIT | Copyright (C) 2012-2014 by various contributors (see AUTHORS) |
| npm | @babel/plugin-syntax-async-generators | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-bigint | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-class-properties | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-class-static-block | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-import-attributes | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-import-meta | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-json-strings | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-jsx | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-logical-assignment-operators | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-nullish-coalescing-operator | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-numeric-separator | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-object-rest-spread | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-optional-catch-binding | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-optional-chaining | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-private-property-in-object | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-top-level-await | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/plugin-syntax-typescript | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/template | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/traverse | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @babel/types | MIT | Copyright (c) 2014-present Sebastian McKenzie and other contributors |
| npm | @bcoe/v8-coverage | MIT | Copyright © 2015-2017 Charles Samborski / Copyright (c) 2017, Contributors |
| npm | @biomejs/biome | MIT OR Apache-2.0 | Copyright (c) 2023 Biome Developers and Contributors. |
| npm | @biomejs/cli-darwin-arm64 | MIT OR Apache-2.0 | Holder unknown (no named credit in metadata) |
| npm | @biomejs/cli-darwin-x64 | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @biomejs/cli-linux-arm64 | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @biomejs/cli-linux-arm64-musl | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @biomejs/cli-linux-x64 | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @biomejs/cli-linux-x64-musl | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @biomejs/cli-win32-arm64 | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @biomejs/cli-win32-x64 | MIT OR Apache-2.0 | Holder unknown (package not installed) |
| npm | @bufbuild/protobuf | (Apache-2.0 AND BSD-3-Clause) | Copyright 2021-2026 Buf Technologies, Inc. / Copyright 2008 Google Inc. All rights reserved. |
| npm | @cacheable/memory | MIT | Holder unknown. Author credit — Jared Wray |
| npm | @cacheable/utils | MIT | Holder unknown. Author credit — Jared Wray |
| npm | @csstools/color-helpers | MIT-0 | Copyright © CSSTools Contributors |
| npm | @csstools/css-calc | MIT | Copyright 2022 Romain Menke, Antonio Laguna |
| npm | @csstools/css-color-parser | MIT | Copyright 2022 Romain Menke, Antonio Laguna |
| npm | @csstools/css-parser-algorithms | MIT | Copyright 2022 Romain Menke, Antonio Laguna |
| npm | @csstools/css-syntax-patches-for-csstree | MIT-0 | Copyright © CSSTools Contributors |
| npm | @csstools/css-tokenizer | MIT | Copyright 2022 Romain Menke, Antonio Laguna |
| npm | @csstools/media-query-list-parser | MIT | Copyright 2022 Romain Menke, Antonio Laguna |
| npm | @csstools/selector-resolve-nested | MIT-0 | Copyright © CSSTools Contributors |
| npm | @csstools/selector-specificity | MIT-0 | Copyright © CSSTools Contributors |
| npm | @destination/prettier-plugin-twig | MIT | Copyright 2022-present, Shopify Inc. / Copyright 2024-present, Destination CMS Ltd |
| npm | @emnapi/core | MIT | Holder unknown (package not installed) / Copyright (c) 2021-present Toyobayashi |
| npm | @emnapi/runtime | MIT | Holder unknown (package not installed) / Copyright (c) 2021-present Toyobayashi |
| npm | @emnapi/wasi-threads | MIT | Holder unknown (package not installed) / Copyright (c) 2021-present Toyobayashi |
| npm | @esbuild/aix-ppc64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/android-arm | MIT | Holder unknown (package not installed) |
| npm | @esbuild/android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/android-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/darwin-arm64 | MIT | Holder unknown (no named credit in metadata) |
| npm | @esbuild/darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/freebsd-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-arm | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-ia32 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-loong64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-mips64el | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-ppc64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-riscv64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-s390x | MIT | Holder unknown (package not installed) |
| npm | @esbuild/linux-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/netbsd-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/netbsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/openbsd-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/openbsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/openharmony-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/sunos-x64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/win32-arm64 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/win32-ia32 | MIT | Holder unknown (package not installed) |
| npm | @esbuild/win32-x64 | MIT | Holder unknown (package not installed) |
| npm | @eslint-community/eslint-utils | MIT | Copyright (c) 2018 Toru Nagashima |
| npm | @eslint-community/regexpp | MIT | Copyright (c) 2018 Toru Nagashima |
| npm | @eslint/config-array | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @eslint/config-helpers | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas, Nicholas C. Zakas |
| npm | @eslint/core | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @eslint/eslintrc | MIT | Copyright OpenJS Foundation and other contributors, |
| npm | @eslint/js | MIT | Copyright OpenJS Foundation and other contributors, |
| npm | @eslint/object-schema | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @eslint/plugin-kit | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @fontsource-variable/jetbrains-mono | OFL-1.1 | Copyright 2020 The JetBrains Mono Project Authors JetBrainsMono-Italic&#91;wght&#93;.ttf: Copyright 2020 The JetBrains Mono Project Authors |
| npm | @harperfast/extended-iterable | Apache-2.0 | Holder unknown. Author credit — Harper |
| npm | @humanfs/core | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @humanfs/node | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @humanfs/types | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zakas |
| npm | @humanwhocodes/module-importer | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zaks |
| npm | @humanwhocodes/retry | Apache-2.0 | Holder unknown. Author credit — Nicholas C. Zaks |
| npm | @inquirer/ansi | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/checkbox | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/confirm | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/core | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/editor | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/expand | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/external-editor | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/figures | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/input | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/number | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/password | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/prompts | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/rawlist | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/search | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/select | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @inquirer/type | MIT | Copyright (c) 2025 Simon Boudrias |
| npm | @isaacs/cliui | ISC | Copyright (c) 2015, Contributors |
| npm | @isaacs/fs-minipass | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | @istanbuljs/load-nyc-config | ISC | Copyright (c) 2019, Contributors |
| npm | @istanbuljs/schema | MIT | Copyright (c) 2019 CFWare, LLC |
| npm | @jest/console | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/core | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/diff-sequences | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/environment | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/environment-jsdom-abstract | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/expect | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/expect-utils | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/fake-timers | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/get-type | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/globals | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/pattern | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/reporters | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/schemas | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/snapshot-utils | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/source-map | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/test-result | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/test-sequencer | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/transform | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jest/types | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | @jridgewell/gen-mapping | MIT | Copyright 2024 Justin Ridgewell |
| npm | @jridgewell/remapping | MIT | Copyright 2024 Justin Ridgewell |
| npm | @jridgewell/resolve-uri | MIT | Copyright 2019 Justin Ridgewell |
| npm | @jridgewell/sourcemap-codec | MIT | Copyright 2024 Justin Ridgewell |
| npm | @jridgewell/trace-mapping | MIT | Copyright 2024 Justin Ridgewell |
| npm | @jsverse/transloco | MIT | Copyright (c) 2019-2024 Netanel Basal, Shahar Kazaz, and Itay Oded. |
| npm | @jsverse/transloco-utils | MIT | Holder unknown (no named credit in metadata) |
| npm | @jsverse/utils | MIT | Holder unknown. Author credit — Shahar Kazaz |
| npm | @keyv/bigmap | MIT | Copyright (c) Jared Wray |
| npm | @keyv/serialize | MIT | Copyright (c) 2017-2021 Luke Childs / Copyright (c) 2021-2022 Jared Wray |
| npm | @listr2/prompt-adapter-inquirer | MIT | Copyright (c) Cenk Kilic |
| npm | @lmdb/lmdb-darwin-arm64 | MIT | Holder unknown. Author credit — Kris Zyp |
| npm | @lmdb/lmdb-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @lmdb/lmdb-linux-arm | MIT | Holder unknown (package not installed) |
| npm | @lmdb/lmdb-linux-arm64 | MIT | Holder unknown (package not installed) |
| npm | @lmdb/lmdb-linux-x64 | MIT | Holder unknown (package not installed) |
| npm | @lmdb/lmdb-win32-arm64 | MIT | Holder unknown (package not installed) |
| npm | @lmdb/lmdb-win32-x64 | MIT | Holder unknown (package not installed) |
| npm | @material/material-color-utilities | Apache-2.0 | Copyright 2021 Google LLC |
| npm | @modelcontextprotocol/core | Apache-2.0 | Copyright (c) 2024-2025 Model Context Protocol a Series of LF Projects, LLC. |
| npm | @modelcontextprotocol/server | Apache-2.0 | Copyright (c) 2024-2025 Model Context Protocol a Series of LF Projects, LLC. |
| npm | @msgpackr-extract/msgpackr-extract-darwin-arm64 | MIT | Holder unknown. Author credit — Kris Zyp |
| npm | @msgpackr-extract/msgpackr-extract-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @msgpackr-extract/msgpackr-extract-linux-arm | MIT | Holder unknown (package not installed) |
| npm | @msgpackr-extract/msgpackr-extract-linux-arm64 | MIT | Holder unknown (package not installed) |
| npm | @msgpackr-extract/msgpackr-extract-linux-x64 | MIT | Holder unknown (package not installed) |
| npm | @msgpackr-extract/msgpackr-extract-win32-x64 | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice | MIT | Copyright (c) 2020 N-API for Rust |
| npm | @napi-rs/nice-android-arm-eabi | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-darwin-arm64 | MIT | Holder unknown (no named credit in metadata) |
| npm | @napi-rs/nice-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-arm-gnueabihf | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-arm64-gnu | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-arm64-musl | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-ppc64-gnu | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-riscv64-gnu | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-s390x-gnu | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-x64-gnu | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-linux-x64-musl | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-openharmony-arm64 | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-win32-arm64-msvc | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-win32-ia32-msvc | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/nice-win32-x64-msvc | MIT | Holder unknown (package not installed) |
| npm | @napi-rs/wasm-runtime | MIT | Holder unknown (package not installed) / Holder unknown. Author credit — LongYinan |
| npm | @nodelib/fs.scandir | MIT | Copyright (c) Denis Malinochkin |
| npm | @nodelib/fs.stat | MIT | Copyright (c) Denis Malinochkin |
| npm | @nodelib/fs.walk | MIT | Copyright (c) Denis Malinochkin |
| npm | @oxc-parser/binding-android-arm-eabi | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-darwin-arm64 | MIT | Holder unknown. Author credit — Boshen and oxc contributors |
| npm | @oxc-parser/binding-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-arm-gnueabihf | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-arm-musleabihf | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-arm64-gnu | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-arm64-musl | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-ppc64-gnu | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-riscv64-gnu | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-riscv64-musl | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-s390x-gnu | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-x64-gnu | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-linux-x64-musl | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-openharmony-arm64 | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-wasm32-wasi | MIT | Holder unknown. Author credit — Boshen and oxc contributors |
| npm | @oxc-parser/binding-win32-arm64-msvc | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-win32-ia32-msvc | MIT | Holder unknown (package not installed) |
| npm | @oxc-parser/binding-win32-x64-msvc | MIT | Holder unknown (package not installed) |
| npm | @oxc-project/types | MIT | Copyright (c) 2024-present VoidZero Inc. &#38; Contributors / Copyright (c) 2023 Boshen |
| npm | @parcel/watcher | MIT | Copyright (c) 2017-present Devon Govett |
| npm | @parcel/watcher-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-darwin-arm64 | MIT | Copyright (c) 2017-present Devon Govett |
| npm | @parcel/watcher-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-linux-arm-glibc | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-linux-arm-musl | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-linux-arm64-glibc | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-linux-arm64-musl | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-linux-x64-glibc | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-linux-x64-musl | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-win32-arm64 | MIT | Holder unknown (package not installed) |
| npm | @parcel/watcher-win32-x64 | MIT | Holder unknown (package not installed) |
| npm | @pkgjs/parseargs | MIT | Copyright Node.js contributors. All rights reserved. |
| npm | @pkgr/core | MIT | Holder unknown. Author credit — JounQin |
| npm | @playwright/test | Apache-2.0 | Copyright (c) Microsoft Corporation |
| npm | @rolldown/binding-android-arm-eabi | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-darwin-arm64 | MIT | Holder unknown (no named credit in metadata) |
| npm | @rolldown/binding-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-arm-gnueabihf | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-arm64-gnu | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-arm64-musl | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-ppc64-gnu | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-s390x-gnu | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-x64-gnu | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-linux-x64-musl | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-openharmony-arm64 | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-win32-arm64-msvc | MIT | Holder unknown (package not installed) |
| npm | @rolldown/binding-win32-x64-msvc | MIT | Holder unknown (package not installed) |
| npm | @rolldown/pluginutils | MIT | Copyright (c) 2026-present, rolldown/plugins repository contributors |
| npm | @rtsao/scc | MIT | Copyright (c) 2019 Ryan Tsao |
| npm | @schematics/angular | MIT | Copyright (c) 2010-2026 Google LLC. |
| npm | @sinclair/typebox | MIT | Copyright (c) 2017-2026 Haydn Paterson |
| npm | @sindresorhus/merge-streams | MIT | Copyright (c) Sindre Sorhus |
| npm | @sinonjs/commons | BSD-3-Clause | Copyright (c) 2018, Sinon.JS |
| npm | @sinonjs/fake-timers | BSD-3-Clause | Copyright (c) 2010-2014, Christian Johansen, All rights reserved. |
| npm | @standard-schema/spec | MIT | Copyright (c) 2024 Colin McDonnell |
| npm | @stylistic/eslint-plugin | MIT | Copyright OpenJS Foundation and other contributors, / Copyright (c) 2023-PRESENT ESLint Stylistic contributors |
| npm | @tailwindcss/node | MIT | Copyright (c) Tailwind Labs, Inc. |
| npm | @tailwindcss/oxide | MIT | Copyright (c) Tailwind Labs, Inc. |
| npm | @tailwindcss/oxide-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-darwin-arm64 | MIT | Copyright (c) Tailwind Labs, Inc. |
| npm | @tailwindcss/oxide-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-linux-arm-gnueabihf | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-linux-arm64-gnu | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-linux-arm64-musl | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-linux-x64-gnu | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-linux-x64-musl | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-wasm32-wasi | MIT | Holder unknown (no named credit in metadata) |
| npm | @tailwindcss/oxide-win32-arm64-msvc | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/oxide-win32-x64-msvc | MIT | Holder unknown (package not installed) |
| npm | @tailwindcss/postcss | MIT | Copyright (c) Tailwind Labs, Inc. |
| npm | @tybys/wasm-util | MIT | Copyright (c) 2022-present Toyobayashi |
| npm | @types/babel__core | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/babel__generator | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/babel__template | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/babel__traverse | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/body-parser | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/connect | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/esrecurse | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/estree | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/express | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/express-serve-static-core | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/gensync | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/http-errors | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/istanbul-lib-coverage | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/istanbul-lib-report | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/istanbul-reports | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/jest | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/jsdom | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/jsesc | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/json-schema | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/json5 | MIT | Holder unknown. Author credit — Jason Swearingen |
| npm | @types/node | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/qs | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/range-parser | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/send | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/serve-static | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/stack-utils | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/tough-cookie | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/yargs | MIT | Copyright (c) Microsoft Corporation. |
| npm | @types/yargs-parser | MIT | Copyright (c) Microsoft Corporation. |
| npm | @typescript-eslint/eslint-plugin | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @typescript-eslint/parser | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @typescript-eslint/project-service | MIT | Copyright (c) 2025 typescript-eslint and other contributors |
| npm | @typescript-eslint/scope-manager | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @typescript-eslint/tsconfig-utils | MIT | Copyright (c) 2025 typescript-eslint and other contributors |
| npm | @typescript-eslint/type-utils | MIT | Copyright (c) 2021 typescript-eslint and other contributors |
| npm | @typescript-eslint/types | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @typescript-eslint/typescript-estree | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @typescript-eslint/utils | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @typescript-eslint/visitor-keys | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | @ungap/structured-clone | ISC | Copyright (c) 2021, Andrea Giammarchi, @WebReflection |
| npm | @unrs/resolver-binding-android-arm-eabi | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-darwin-arm64 | MIT | Holder unknown (no named credit in metadata) |
| npm | @unrs/resolver-binding-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-freebsd-x64 | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-arm-gnueabihf | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-arm-musleabihf | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-arm64-gnu | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-arm64-musl | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-loong64-gnu | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-loong64-musl | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-ppc64-gnu | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-riscv64-gnu | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-riscv64-musl | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-s390x-gnu | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-x64-gnu | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-linux-x64-musl | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-openharmony-arm64 | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-wasm32-wasi | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-win32-arm64-msvc | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-win32-ia32-msvc | MIT | Holder unknown (package not installed) |
| npm | @unrs/resolver-binding-win32-x64-msvc | MIT | Holder unknown (package not installed) |
| npm | @vitejs/plugin-basic-ssl | MIT | Copyright (c) 2019-present, Yuxi (Evan) You and contributors |
| npm | abbrev | ISC | Copyright (c) Isaac Z. Schlueter and Contributors / Copyright Isaac Z. Schlueter and Contributors |
| npm | accepts | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2015 Douglas Christopher Wilson |
| npm | acorn | MIT | Copyright (C) 2012-2022 by various contributors (see AUTHORS) |
| npm | acorn-jsx | MIT | Copyright (C) 2012-2017 by Ingvar Stepanyan |
| npm | agent-base | MIT | Copyright (c) 2013 Nathan Rajlich |
| npm | ajv | MIT | Copyright (c) 2015-2021 Evgeny Poberezkin / Copyright (c) 2015-2017 Evgeny Poberezkin |
| npm | ajv-formats | MIT | Copyright (c) 2020 Evgeny Poberezkin |
| npm | angular-eslint | MIT | Copyright (c) 2020 James Henry |
| npm | ansi-escapes | MIT | Copyright (c) Sindre Sorhus |
| npm | ansi-regex | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | ansi-styles | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | anymatch | ISC | Copyright (c) 2019 Elan Shanker, Paul Miller |
| npm | argparse | MIT / Python-2.0 | Copyright (C) 2012 by Vitaly Puzrin / Copyright (c) 1991 - 1995, Stichting Mathematisch Centrum Amsterdam, |
| npm | aria-query | Apache-2.0 | Copyright 2020 A11yance |
| npm | array-buffer-byte-length | MIT | Copyright (c) 2023 Inspect JS |
| npm | array-includes | MIT | Copyright (C) 2015 Jordan Harband |
| npm | array.prototype.findlastindex | MIT | Copyright (c) 2021 ECMAScript Shims |
| npm | array.prototype.flat | MIT | Copyright (c) 2017 ECMAScript Shims |
| npm | array.prototype.flatmap | MIT | Copyright (c) 2017 ECMAScript Shims |
| npm | arraybuffer.prototype.slice | MIT | Copyright (c) 2023 ECMAScript Shims |
| npm | astral-regex | MIT | Copyright (c) Kevin Mårtensson (github.com/kevva) |
| npm | async-function | MIT | Copyright (c) 2016 EduardoRFS |
| npm | async-generator-function | MIT | Copyright (c) 2016 EduardoRFS |
| npm | available-typed-arrays | MIT | Copyright (c) 2020 Inspect JS |
| npm | axe-core | MPL-2.0 | Copyright (c) 2015 - 2026 Deque Systems, Inc. |
| npm | axobject-query | Apache-2.0 | Copyright 2020 A11yance |
| npm | babel-jest | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | babel-plugin-istanbul | BSD-3-Clause | Copyright (c) 2016, Istanbul Code Coverage |
| npm | babel-plugin-jest-hoist | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | babel-preset-current-node-syntax | MIT | Copyright (c) 2020 Nicolò Ribaudo and other contributors |
| npm | babel-preset-jest | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | balanced-match | MIT | Copyright (c) 2013 Julian Gruber / Holder unknown (no named credit in metadata) |
| npm | baseline-browser-mapping | Apache-2.0 | Holder unknown (no named credit in metadata) |
| npm | beasties | Apache-2.0 | Copyright 2018 Google Inc. / Copyright 2024 Daniel Roe |
| npm | body-parser | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2014-2015 Douglas Christopher Wilson |
| npm | boolbase | ISC | Copyright (c) 2014-2015, Felix Boehm |
| npm | brace-expansion | MIT | Copyright (c) 2013 Julian Gruber / Copyright Julian Gruber |
| npm | braces | MIT | Copyright (c) 2014-present, Jon Schlinkert. |
| npm | browserslist | MIT | Copyright 2014 Andrey Sitnik and other contributors |
| npm | bs-logger | MIT | Copyright (c) 2018 Huafu Gandon |
| npm | bser | MIT | Copyright (c) Meta Platforms, Inc. and its affiliates. |
| npm | buffer-from | MIT | Copyright (c) 2016, 2018 Linus Unnebäck |
| npm | bytes | MIT | Copyright (c) 2012-2014 TJ Holowaychuk / Copyright (c) 2015 Jed Watson |
| npm | cacheable | MIT | Holder unknown. Author credit — Jared Wray |
| npm | call-bind | MIT | Copyright (c) 2020 Jordan Harband |
| npm | call-bind-apply-helpers | MIT | Copyright (c) 2024 Jordan Harband |
| npm | call-bound | MIT | Copyright (c) 2024 Jordan Harband |
| npm | callsites | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | camelcase | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | caniuse-lite | CC-BY-4.0 | Holder unknown. Author credit — Ben Briggs |
| npm | chalk | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | char-regex | MIT | Copyright (c) 2019 Richie Bendall |
| npm | chardet | MIT | Copyright (C) 2024 Dmitry Shirokov |
| npm | chokidar | MIT | Copyright (c) 2012 Paul Miller, Elan Shanker |
| npm | chownr | BlueOak-1.0.0 | Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | ci-info | MIT | Copyright (c) 2016 Thomas Watson Steen |
| npm | cjs-module-lexer | MIT | Copyright (C) 2018-2020 Guy Bedford |
| npm | cli-cursor | MIT | Copyright (c) Sindre Sorhus |
| npm | cli-spinners | MIT | Copyright (c) Sindre Sorhus |
| npm | cli-truncate | MIT | Copyright (c) Sindre Sorhus |
| npm | cli-width | ISC | Copyright (c) 2015, Ilya Radchenko |
| npm | cliui | ISC | Copyright (c) 2015, Contributors |
| npm | co | MIT | Copyright (c) 2014 TJ Holowaychuk |
| npm | collect-v8-coverage | MIT | Copyright (c) 2019 Simen Bekkhus |
| npm | color-convert | MIT | Copyright (c) 2011-2016 Heather Arthur |
| npm | color-name | MIT | Copyright (c) 2015 Dmitry Ivanov |
| npm | colord | MIT | Copyright (c) 2020 Vlad Shilov |
| npm | colorjs.io | MIT | Copyright (c) 2021 Lea Verou, Chris Lilley |
| npm | concat-map | MIT | Holder unknown. Author credit — James Halliday |
| npm | content-disposition | MIT | Copyright (c) 2014-2017 Douglas Christopher Wilson |
| npm | content-type | MIT | Copyright (c) 2015 Douglas Christopher Wilson |
| npm | convert-source-map | MIT | Copyright 2013 Thorsten Lorenz. |
| npm | cookie | MIT | Copyright (c) 2012-2014 Roman Shtylman / Copyright (c) 2015 Douglas Christopher Wilson |
| npm | cookie-signature | MIT | Copyright (c) 2012–2024 LearnBoost and other contributors; |
| npm | cosmiconfig | MIT | Copyright (c) 2015 David Clark |
| npm | cross-spawn | MIT | Copyright (c) 2018 Made With MOXY Lda |
| npm | css-functions-list | MIT | Copyright (c) Ivan Nikolić |
| npm | css-select | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | css-tree | MIT | Copyright (C) 2016-2026 by Roman Dvornov |
| npm | css-what | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | cssesc | MIT | Copyright Mathias Bynens |
| npm | cssstyle | MIT | Copyright (c) Chad Walker |
| npm | data-urls | MIT | Copyright © Domenic Denicola |
| npm | data-view-buffer | MIT | Copyright (c) 2023 Jordan Harband |
| npm | data-view-byte-length | MIT | Copyright (c) 2024 Jordan Harband |
| npm | data-view-byte-offset | MIT | Copyright (c) 2024 Jordan Harband |
| npm | debug | MIT | Copyright (c) 2014-2017 TJ Holowaychuk / Copyright (c) 2018-2021 Josh Junon / Copyright (c) 2014 TJ Holowaychuk |
| npm | decimal.js | MIT | Copyright (c) 2025 Michael Mclaughlin |
| npm | dedent | MIT | Holder unknown. Author credit — Desmond Brand |
| npm | deep-is | MIT | Copyright (c) 2012, 2013 Thorsten Lorenz / Copyright (c) 2012 James Halliday / Copyright (c) 2009 Thomas Robinson |
| npm | deepmerge | MIT | Copyright (c) 2012 James Halliday, Josh Duff, and other contributors |
| npm | define-data-property | MIT | Copyright (c) 2023 Jordan Harband |
| npm | define-properties | MIT | Copyright (C) 2015 Jordan Harband |
| npm | depd | MIT | Copyright (c) 2014-2018 Douglas Christopher Wilson |
| npm | detect-libc | Apache-2.0 | Holder unknown. Author credit — Lovell Fuller |
| npm | detect-newline | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | doctrine | Apache-2.0 | Holder unknown. Author credit — Yusuke Suzuki, Dan Tao, Andrew Eisenberg, Yusuke Suzuki, Dan Tao, Andrew Eisenberg, Yusuke Suzuki |
| npm | dom-serializer | MIT | Copyright © 2022 The Cheerio contributors |
| npm | domelementtype | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | domhandler | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | domutils | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | dunder-proto | MIT | Copyright (c) 2024 ECMAScript Shims |
| npm | eastasianwidth | MIT | Holder unknown. Author credit — Masaki Komagata |
| npm | ee-first | MIT | Copyright (c) 2014 Jonathan Ong |
| npm | electron-to-chromium | ISC | Copyright 2018 Kilian Valkhof |
| npm | emittery | MIT | Copyright (c) Sindre Sorhus |
| npm | emoji-regex | MIT | Copyright Mathias Bynens |
| npm | empathic | MIT | Copyright (c) Luke Edwards (lukeed.com) |
| npm | encodeurl | MIT | Copyright (c) 2016 Douglas Christopher Wilson |
| npm | enhanced-resolve | MIT | Copyright JS Foundation and other contributors |
| npm | entities | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | env-paths | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | environment | MIT | Copyright (c) Sindre Sorhus |
| npm | error-ex | MIT | Copyright (c) 2015 JD Ballard |
| npm | es-abstract | MIT | Copyright (C) 2015 Jordan Harband |
| npm | es-abstract-get | MIT | Copyright (c) 2026 Jordan Harband |
| npm | es-define-property | MIT | Copyright (c) 2024 Jordan Harband |
| npm | es-errors | MIT | Copyright (c) 2024 Jordan Harband |
| npm | es-module-lexer | MIT | Copyright (C) 2018-2022 Guy Bedford |
| npm | es-object-atoms | MIT | Copyright (c) 2024 Jordan Harband |
| npm | es-set-tostringtag | MIT | Copyright (c) 2022 ECMAScript Shims |
| npm | es-shim-unscopables | MIT | Copyright (c) 2022 Jordan Harband |
| npm | es-to-primitive | MIT | Copyright (c) 2015 Jordan Harband |
| npm | esbuild | MIT | Copyright (c) 2020 Evan Wallace |
| npm | esbuild-wasm | MIT | Copyright (c) 2020 Evan Wallace |
| npm | escalade | MIT | Copyright (c) Luke Edwards (lukeed.com) |
| npm | escape-html | MIT | Copyright (c) 2012-2013 TJ Holowaychuk / Copyright (c) 2015 Andreas Lubbe / Copyright (c) 2015 Tiancheng "Timothy" Gu |
| npm | escape-string-regexp | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | eslint | MIT | Copyright OpenJS Foundation and other contributors, |
| npm | eslint-import-resolver-node | MIT | Copyright (c) 2015 Ben Mosher |
| npm | eslint-module-utils | MIT | Copyright (c) 2015 Ben Mosher |
| npm | eslint-plugin-import | MIT | Copyright (c) 2015 Ben Mosher |
| npm | eslint-scope | BSD-2-Clause | Copyright JS Foundation and other contributors, / Copyright (C) 2012-2013 Yusuke Suzuki (twitter: @Constellation) and other contributors. |
| npm | eslint-visitor-keys | Apache-2.0 | Copyright contributors |
| npm | espree | BSD-2-Clause | Copyright (c) Open JS Foundation |
| npm | esprima | BSD-2-Clause | Copyright JS Foundation and other contributors, |
| npm | esquery | BSD-3-Clause | Copyright (c) 2013, Joel Feenstra |
| npm | esrecurse | BSD-2-Clause | Copyright (C) 2014 Yusuke Suzuki |
| npm | estraverse | BSD-2-Clause | Copyright (C) 2012-2013 Yusuke Suzuki / Copyright (C) 2012 Ariya Hidayat / Copyright (C) 2014 Yusuke Suzuki |
| npm | esutils | BSD-2-Clause | Copyright (C) 2013 Yusuke Suzuki / Copyright (C) 2013-2014 Yusuke Suzuki / Copyright (C) 2014 Ivan Nikulin |
| npm | etag | MIT | Copyright (c) 2014-2016 Douglas Christopher Wilson |
| npm | execa | MIT | Copyright (c) Sindre Sorhus |
| npm | exit-x | MIT | Copyright (c) 2013 "Cowboy" Ben Alman |
| npm | expect | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | exponential-backoff | Apache-2.0 | Copyright 2019 Coveo Solutions Inc. |
| npm | express | MIT | Copyright (c) 2009-2014 TJ Holowaychuk / Copyright (c) 2013-2014 Roman Shtylman / Copyright (c) 2014-2015 Douglas Christopher Wilson |
| npm | fast-deep-equal | MIT | Copyright (c) 2017 Evgeny Poberezkin |
| npm | fast-glob | MIT | Copyright (c) Denis Malinochkin |
| npm | fast-json-stable-stringify | MIT | Copyright (c) 2017 Evgeny Poberezkin / Copyright (c) 2013 James Halliday |
| npm | fast-levenshtein | MIT | Copyright (c) 2013 Ramesh Nair |
| npm | fast-string-truncated-width | MIT | Copyright (c) 2024-present Fabio Spampinato |
| npm | fast-string-width | MIT | Copyright (c) 2024-present Fabio Spampinato |
| npm | fast-uri | BSD-3-Clause | Copyright (c) 2011-2021, Gary Court until / Copyright (c) 2021-present The Fastify team |
| npm | fast-wrap-ansi | MIT | Copyright (c) 2025 James Garbutt / Copyright (c) Sindre Sorhus |
| npm | fastest-levenshtein | MIT | Copyright (c) 2020 Kasper Unn Weihe |
| npm | fastq | ISC | Copyright (c) 2015-2020, Matteo Collina |
| npm | fb-watchman | MIT | Copyright (c) Meta Platforms, Inc. and its affiliates. |
| npm | fdir | MIT | Copyright 2023 Abdullah Atta |
| npm | file-entry-cache | MIT | Holder unknown. Author credit — Jared Wray / Copyright (c) Roy Riojas &#38; Jared Wray |
| npm | fill-range | MIT | Copyright (c) 2014-present, Jon Schlinkert. |
| npm | finalhandler | MIT | Copyright (c) 2014-2022 Douglas Christopher Wilson |
| npm | find-up | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | flat-cache | MIT | Copyright (c) Roy Riojas and Jared Wray / Holder unknown. Author credit — Jared Wray |
| npm | flatted | ISC | Copyright (c) 2018-2020, Andrea Giammarchi, @WebReflection |
| npm | flru | MIT | Copyright (c) Luke Edwards (lukeed.com) |
| npm | for-each | MIT | Copyright (c) 2012 Raynos. |
| npm | foreground-child | ISC | Copyright (c) 2015-2023 Isaac Z. Schlueter and Contributors |
| npm | forwarded | MIT | Copyright (c) 2014-2017 Douglas Christopher Wilson |
| npm | fresh | MIT | Copyright (c) 2012 TJ Holowaychuk / Copyright (c) 2016-2017 Douglas Christopher Wilson |
| npm | fsevents | MIT | Copyright (C) 2010-2020 by Philipp Dunkel, Ben Noordhuis, Elan Shankar, Paul Miller |
| npm | function-bind | MIT | Copyright (c) 2013 Raynos. |
| npm | function.prototype.name | MIT | Copyright (c) 2016 Jordan Harband |
| npm | functions-have-names | MIT | Copyright (c) 2019 Jordan Harband |
| npm | generator-function | MIT | Copyright (c) 2015 Tiancheng “Timothy” Gu |
| npm | gensync | MIT | Copyright 2018 Logan Smyth |
| npm | get-caller-file | ISC | Copyright 2018 Stefan Penner |
| npm | get-east-asian-width | MIT | Copyright (c) Sindre Sorhus |
| npm | get-intrinsic | MIT | Copyright (c) 2020 Jordan Harband |
| npm | get-package-type | MIT | Copyright (c) 2020 CFWare, LLC |
| npm | get-proto | MIT | Copyright (c) 2025 Jordan Harband |
| npm | get-stream | MIT | Copyright (c) Sindre Sorhus |
| npm | get-symbol-description | MIT | Copyright (c) 2021 Inspect JS |
| npm | glob | BlueOak-1.0.0 / ISC | Copyright (c) 2009-2023 Isaac Z. Schlueter and Contributors / Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | glob-parent | ISC | Copyright (c) 2015, 2019 Elan Shanker / Copyright (c) 2015, 2019 Elan Shanker, 2021 Blaine Bublitz, Eric Schoffstall and other contributors |
| npm | global-modules | MIT | Copyright (c) 2015-present, Jon Schlinkert. |
| npm | global-prefix | MIT | Copyright (c) 2015-present, Jon Schlinkert. |
| npm | globals | MIT | Copyright (c) Sindre Sorhus |
| npm | globalthis | MIT | Copyright (c) 2016 Jordan Harband |
| npm | globby | MIT | Copyright (c) Sindre Sorhus |
| npm | globjoin | MIT | Copyright (c) 2016 amobiz |
| npm | gopd | MIT | Copyright (c) 2022 Jordan Harband |
| npm | graceful-fs | ISC | Copyright (c) 2011-2022 Isaac Z. Schlueter, Ben Noordhuis, and Contributors |
| npm | handlebars | MIT | Copyright (C) 2011-2019 by Yehuda Katz |
| npm | has-bigints | MIT | Copyright (c) 2019 Jordan Harband |
| npm | has-flag | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | has-property-descriptors | MIT | Copyright (c) 2022 Inspect JS |
| npm | has-proto | MIT | Copyright (c) 2022 Inspect JS |
| npm | has-symbols | MIT | Copyright (c) 2016 Jordan Harband |
| npm | has-tostringtag | MIT | Copyright (c) 2021 Inspect JS |
| npm | hashery | MIT | Copyright (c) 2025 Jared Wray |
| npm | hasown | MIT | Copyright (c) Jordan Harband and contributors |
| npm | highlight.js | BSD-3-Clause | Copyright (c) 2006, Ivan Sagalaev. |
| npm | hookified | MIT | Holder unknown. Author credit — Jared Wray |
| npm | hosted-git-info | ISC | Copyright (c) 2015, Rebecca Turner |
| npm | html-encoding-sniffer | MIT | Copyright © Domenic Denicola |
| npm | html-escaper | MIT | Copyright (C) 2017-present by Andrea Giammarchi - @WebReflection |
| npm | html-styles | MIT | Copyright Mario Nebl |
| npm | html-tags | MIT | Copyright (c) Sindre Sorhus |
| npm | htmlparser2 | MIT | Copyright 2010, 2011, Chris Winberry . All rights reserved. |
| npm | http-errors | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2016 Douglas Christopher Wilson |
| npm | http-proxy-agent | MIT | Copyright (c) 2013 Nathan Rajlich |
| npm | https-proxy-agent | MIT | Copyright (c) 2013 Nathan Rajlich |
| npm | human-signals | Apache-2.0 | Copyright 2019 ehmicky |
| npm | iconv-lite | MIT | Copyright (c) 2011 Alexander Shtuchkin |
| npm | ignore | MIT | Copyright (c) 2013 Kael Zhang, contributors |
| npm | immutable | MIT | Copyright (c) 2014-present, Lee Byron and other contributors. |
| npm | import-fresh | MIT | Copyright (c) Sindre Sorhus |
| npm | import-local | MIT | Copyright (c) Sindre Sorhus |
| npm | import-meta-resolve | MIT | Copyright (c) Titus Wormer / Copyright Node.js contributors. All rights reserved. / Copyright Joyent, Inc. and other Node contributors. All rights reserved. |
| npm | imurmurhash | MIT | Holder unknown. Author credit — Jens Taylor |
| npm | inherits | ISC | Copyright (c) Isaac Z. Schlueter |
| npm | ini | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | internal-slot | MIT | Copyright (c) 2019 Jordan Harband |
| npm | ipaddr.js | MIT | Copyright (C) 2011-2017 whitequark |
| npm | is-array-buffer | MIT | Copyright (c) 2015 Chen Gengyuan, Inspect JS |
| npm | is-arrayish | MIT | Copyright (c) 2015 JD Ballard |
| npm | is-async-function | MIT | Copyright (c) 2021 Jordan Harband |
| npm | is-bigint | MIT | Copyright (c) 2018 Jordan Harband |
| npm | is-boolean-object | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-callable | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-core-module | MIT | Copyright (c) 2014 Dave Justice |
| npm | is-data-view | MIT | Copyright (c) 2024 Inspect JS |
| npm | is-date-object | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-document.all | MIT | Copyright (c) 2026 Inspect JS |
| npm | is-extglob | MIT | Copyright (c) 2014-2016, Jon Schlinkert |
| npm | is-finalizationregistry | MIT | Copyright (c) 2020 Inspect JS |
| npm | is-fullwidth-code-point | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | is-generator-fn | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | is-generator-function | MIT | Copyright (c) 2014 Jordan Harband |
| npm | is-glob | MIT | Copyright (c) 2014-2017, Jon Schlinkert. |
| npm | is-interactive | MIT | Copyright (c) Sindre Sorhus |
| npm | is-map | MIT | Copyright (c) 2019 Inspect JS |
| npm | is-negative-zero | MIT | Copyright (c) 2014 Jordan Harband |
| npm | is-number | MIT | Copyright (c) 2014-present, Jon Schlinkert. |
| npm | is-number-object | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-path-inside | MIT | Copyright (c) Sindre Sorhus |
| npm | is-plain-object | MIT | Copyright (c) 2014-2017, Jon Schlinkert. |
| npm | is-potential-custom-element-name | MIT | Copyright Mathias Bynens |
| npm | is-promise | MIT | Copyright (c) 2014 Forbes Lindesay |
| npm | is-regex | MIT | Copyright (c) 2014 Jordan Harband |
| npm | is-set | MIT | Copyright (c) 2019 Inspect JS |
| npm | is-shared-array-buffer | MIT | Copyright (c) 2021 Inspect JS |
| npm | is-stream | MIT | Copyright (c) Sindre Sorhus |
| npm | is-string | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-symbol | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-typed-array | MIT | Copyright (c) 2015 Jordan Harband |
| npm | is-unicode-supported | MIT | Copyright (c) Sindre Sorhus |
| npm | is-weakmap | MIT | Copyright (c) 2019 Inspect JS |
| npm | is-weakref | MIT | Copyright (c) 2020 Inspect JS |
| npm | is-weakset | MIT | Copyright (c) 2019 Inspect JS |
| npm | isarray | MIT | Holder unknown. Author credit — Julian Gruber / Copyright (c) 2013 Julian Gruber |
| npm | isexe | BlueOak-1.0.0 / ISC | Copyright (c) Isaac Z. Schlueter and Contributors / Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | isobject | MIT | Copyright (c) 2014-2016, Jon Schlinkert. |
| npm | istanbul-lib-coverage | BSD-3-Clause | Copyright 2012-2015 Yahoo! Inc. |
| npm | istanbul-lib-instrument | BSD-3-Clause | Copyright 2012-2015 Yahoo! Inc. |
| npm | istanbul-lib-report | BSD-3-Clause | Copyright 2012-2015 Yahoo! Inc. |
| npm | istanbul-lib-source-maps | BSD-3-Clause | Copyright 2015 Yahoo! Inc. |
| npm | istanbul-reports | BSD-3-Clause | Copyright 2012-2015 Yahoo! Inc. |
| npm | jackspeak | BlueOak-1.0.0 | Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | jest | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-changed-files | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-circus | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-cli | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-config | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-diff | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-docblock | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-each | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-environment-jsdom | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-environment-node | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-haste-map | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-leak-detector | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-matcher-utils | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-message-util | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-mock | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-preset-angular | MIT | Copyright (c) 2017 Michał Pierzchała |
| npm | jest-regex-util | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-resolve | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-resolve-dependencies | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-runner | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-runtime | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-snapshot | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-util | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-validate | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-watcher | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jest-worker | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | jiti | MIT | Copyright (c) Pooya Parsa |
| npm | js-tokens | MIT | Copyright (c) 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025 Simon Lydell / Copyright (c) 2014, 2015, 2016, 2017, 2018 Simon Lydell |
| npm | js-yaml | MIT | Copyright (C) 2011-2015 by Vitaly Puzrin |
| npm | jsdom | MIT | Copyright (c) 2010 Elijah Insua |
| npm | jsesc | MIT | Copyright Mathias Bynens |
| npm | json-buffer | MIT | Copyright (c) 2013 Dominic Tarr |
| npm | json-parse-even-better-errors | MIT | Copyright 2017 Kat Marchán / Copyright npm, Inc. |
| npm | json-schema-traverse | MIT | Copyright (c) 2017 Evgeny Poberezkin |
| npm | json-stable-stringify-without-jsonify | MIT | Holder unknown. Author credit — James Halliday |
| npm | json5 | MIT | Copyright (c) 2012-2018 Aseem Kishore, and &#91;others&#93;. |
| npm | jsonc-parser | MIT | Copyright (c) Microsoft |
| npm | keyv | MIT | Holder unknown. Author credit — Jared Wray / Copyright (c) 2017-2021 Luke Childs / Copyright (c) 2021-2022 Jared Wray |
| npm | kind-of | MIT | Copyright (c) 2014-2017, Jon Schlinkert. |
| npm | known-css-properties | MIT | Copyright (c) 2017 Mavrix Technologies |
| npm | leven | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | levn | MIT | Copyright (c) George Zahariev |
| npm | lightningcss | MPL-2.0 | Holder unknown (no named credit in metadata) |
| npm | lightningcss-android-arm64 | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-darwin-arm64 | MPL-2.0 | Holder unknown (no named credit in metadata) |
| npm | lightningcss-darwin-x64 | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-freebsd-x64 | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-linux-arm-gnueabihf | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-linux-arm64-gnu | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-linux-arm64-musl | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-linux-x64-gnu | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-linux-x64-musl | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-win32-arm64-msvc | MPL-2.0 | Holder unknown (package not installed) |
| npm | lightningcss-win32-x64-msvc | MPL-2.0 | Holder unknown (package not installed) |
| npm | line-column | MIT | Copyright (c) 2016 IRIDE Monad |
| npm | lines-and-columns | MIT | Copyright (c) 2015 Brian Donovan |
| npm | listr2 | MIT | Copyright (c) Cenk Kilic, Sam Verschueren (github.com/SamVerschueren) |
| npm | lmdb | MIT | Holder unknown. Author credit — Kris Zyp |
| npm | locate-path | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | lodash.memoize | MIT | Copyright jQuery Foundation and other contributors |
| npm | lodash.merge | MIT | Copyright OpenJS Foundation and other contributors |
| npm | lodash.truncate | MIT | Copyright jQuery Foundation and other contributors |
| npm | log-symbols | MIT | Copyright (c) Sindre Sorhus |
| npm | log-update | MIT | Copyright (c) Sindre Sorhus |
| npm | lru-cache | BlueOak-1.0.0 / ISC | Copyright (c) 2010-2023 Isaac Z. Schlueter and Contributors / Holder unknown. Author credit — Isaac Z. Schlueter / Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | magic-string | MIT | Copyright 2018 Rich Harris |
| npm | make-dir | MIT | Copyright (c) Sindre Sorhus |
| npm | make-error | ISC | Copyright 2014 Julien Fontanet |
| npm | math-intrinsics | MIT | Copyright (c) 2024 ECMAScript Shims |
| npm | mathml-tag-names | MIT | Copyright (c) Titus Wormer |
| npm | mdn-data | CC0-1.0 | Holder unknown. Author credit — Mozilla Developer Network |
| npm | media-typer | MIT | Copyright (c) 2014-2017 Douglas Christopher Wilson |
| npm | meow | MIT | Copyright (c) Sindre Sorhus |
| npm | merge-descriptors | MIT | Copyright (c) Jonathan Ong / Copyright (c) Douglas Christopher Wilson / Copyright (c) Sindre Sorhus |
| npm | merge-stream | MIT | Copyright (c) Stephen Sugden (stephensugden.com) |
| npm | merge2 | MIT | Copyright (c) 2014-2020 Teambition |
| npm | micromatch | MIT | Copyright (c) 2014-present, Jon Schlinkert. |
| npm | mime-db | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2015-2022 Douglas Christopher Wilson |
| npm | mime-types | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2015 Douglas Christopher Wilson |
| npm | mimic-fn | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | mimic-function | MIT | Copyright (c) Sindre Sorhus |
| npm | minimatch | BlueOak-1.0.0 / ISC | Holder unknown. Author credit — Isaac Z. Schlueter / Copyright (c) Isaac Z. Schlueter and Contributors / Copyright (c) 2011-2023 Isaac Z. Schlueter and Contributors |
| npm | minimist | MIT | Holder unknown. Author credit — James Halliday |
| npm | minipass | BlueOak-1.0.0 | Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | minizlib | MIT | Copyright (c) 2017-2023 Isaac Z. Schlueter and Contributors / Copyright (c) 2017-2023 Node.js contributors. All rights reserved. / Copyright (c) 2017-2023 Joyent, Inc. and other Node contributors. All rights reserved. |
| npm | mrmime | MIT | Copyright (c) Luke Edwards |
| npm | ms | MIT | Copyright (c) 2020 Vercel, Inc. |
| npm | msgpackr | MIT | Copyright (c) 2020 Kris Zyp |
| npm | msgpackr-extract | MIT | Copyright (c) 2020 Kris Zyp |
| npm | mute-stream | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | nanoid | MIT | Copyright 2017 Andrey Sitnik |
| npm | napi-postinstall | MIT | Copyright (c) 2021-present UnTS |
| npm | natural-compare | MIT | Holder unknown. Author credit — Lauri Rooden |
| npm | negotiator | MIT | Copyright (c) 2012-2014 Federico Romero / Copyright (c) 2012-2014 Isaac Z. Schlueter / Copyright (c) 2014-2015 Douglas Christopher Wilson |
| npm | neo-async | MIT | Copyright (c) 2014-2018 Suguru Motegi |
| npm | node-addon-api | MIT | Copyright (c) 2017 Node.js API collaborators |
| npm | node-exports-info | MIT | Copyright (c) 2022 Inspect JS |
| npm | node-gyp | MIT | Copyright (c) 2012 Nathan Rajlich |
| npm | node-gyp-build-optional-packages | MIT | Copyright (c) 2017 Mathias Buus |
| npm | node-int64 | MIT | Copyright (c) 2014 Robert Kieffer |
| npm | node-releases | MIT | Copyright (c) 2017 Sergey Rubanov |
| npm | nopt | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | normalize-path | MIT | Copyright (c) 2014-2018, Jon Schlinkert. |
| npm | npm-package-arg | ISC | Copyright (c) npm, Inc. |
| npm | npm-run-path | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | nth-check | BSD-2-Clause | Copyright (c) Felix Böhm |
| npm | nwsapi | MIT | Copyright (c) 2007-2026 Diego Perini |
| npm | object-inspect | MIT | Copyright (c) 2013 James Halliday |
| npm | object-keys | MIT | Copyright (C) 2013 Jordan Harband |
| npm | object.assign | MIT | Copyright (c) 2014 Jordan Harband |
| npm | object.entries | MIT | Copyright (c) 2015 Jordan Harband |
| npm | object.fromentries | MIT | Copyright (c) 2018 Jordan Harband |
| npm | object.groupby | MIT | Copyright (c) 2023 ECMAScript Shims |
| npm | object.values | MIT | Copyright (c) 2015 Jordan Harband |
| npm | obug | MIT | Copyright © 2025-PRESENT Kevin Deng / Copyright (c) 2014-2017 TJ Holowaychuk / Copyright (c) 2018-2021 Josh Junon |
| npm | ohm-js | MIT | Holder unknown. Author credit — Alex Warth |
| npm | on-finished | MIT | Copyright (c) 2013 Jonathan Ong / Copyright (c) 2014 Douglas Christopher Wilson |
| npm | once | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | onetime | MIT | Copyright (c) Sindre Sorhus |
| npm | optionator | MIT | Copyright (c) George Zahariev |
| npm | ora | MIT | Copyright (c) Sindre Sorhus |
| npm | ordered-binary | MIT | Copyright (c) 2018 Kris Zyp |
| npm | own-keys | MIT | Copyright (c) 2024 Jordan Harband |
| npm | oxc-parser | MIT | Copyright (c) 2024-present VoidZero Inc. &#38; Contributors / Copyright (c) 2023 Boshen |
| npm | p-limit | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | p-locate | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | p-try | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | package-json-from-dist | BlueOak-1.0.0 | Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | parent-module | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | parse-json | MIT | Copyright (c) Sindre Sorhus |
| npm | parse5 | MIT | Copyright (c) 2013-2019 Ivan Nikulin |
| npm | parse5-html-rewriting-stream | MIT | Copyright (c) 2013-2019 Ivan Nikulin |
| npm | parse5-sax-parser | MIT | Copyright (c) 2013-2019 Ivan Nikulin |
| npm | parseurl | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2014-2017 Douglas Christopher Wilson |
| npm | path-exists | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | path-key | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | path-parse | MIT | Copyright (c) 2015 Javier Blanco |
| npm | path-scurry | BlueOak-1.0.0 | Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | path-to-regexp | MIT | Copyright (c) 2014 Blake Embrey |
| npm | path-type | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | picocolors | ISC | Copyright (c) 2021-2024 Oleksii Raspopov, Kostiantyn Denysov, Anton Verinov |
| npm | picomatch | MIT | Copyright (c) 2017-present, Jon Schlinkert. |
| npm | pirates | MIT | Copyright (c) 2016-2018 Ari Porad |
| npm | piscina | MIT | Copyright (c) 2026 James M Snell and the Piscina contributors |
| npm | pkg-dir | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | playwright | Apache-2.0 | Copyright (c) Microsoft Corporation |
| npm | playwright-core | Apache-2.0 | Copyright (c) Microsoft Corporation |
| npm | possible-typed-array-names | MIT | Copyright (c) 2024 Jordan Harband |
| npm | postcss | MIT | Copyright 2013 Andrey Sitnik |
| npm | postcss-media-query-parser | MIT | Holder unknown. Author credit — dryoma |
| npm | postcss-resolve-nested-selector | MIT | Copyright (c) 2016 David Clark / Copyright © CSSTools Contributors |
| npm | postcss-safe-parser | MIT | Copyright 2013 Andrey Sitnik |
| npm | postcss-scss | MIT | Copyright 2013 Andrey Sitnik |
| npm | postcss-selector-parser | MIT | Copyright (c) Ben Briggs |
| npm | postcss-value-parser | MIT | Copyright (c) Bogdan Chadkin |
| npm | prelude-ls | MIT | Copyright (c) George Zahariev |
| npm | prettier | MIT | Copyright © James Long and contributors |
| npm | pretty-format | MIT | Copyright (c) Meta Platforms, Inc. and affiliates. / Copyright Contributors to the Jest project. |
| npm | proc-log | ISC | Copyright (c) GitHub, Inc. |
| npm | proxy-addr | MIT | Copyright (c) 2014-2016 Douglas Christopher Wilson |
| npm | proxy-agent-negotiate | MIT | Holder unknown. Author credit — Nathan Rajlich |
| npm | punycode | MIT | Copyright Mathias Bynens |
| npm | pure-rand | MIT | Copyright (c) 2018 Nicolas DUBIEN |
| npm | qified | MIT | Holder unknown. Author credit — Jared Wray |
| npm | qs | BSD-3-Clause | Copyright (c) 2014, Nathan LaFreniere and other contributors |
| npm | queue-microtask | MIT | Copyright (c) Feross Aboukhadijeh |
| npm | range-parser | MIT | Copyright (c) 2012-2014 TJ Holowaychuk / Copyright (c) 2015-2016 Douglas Christopher Wilson |
| npm | raw-body | MIT | Copyright (c) 2013-2014 Jonathan Ong / Copyright (c) 2014-2022 Douglas Christopher Wilson |
| npm | react-is | MIT | Copyright (c) Facebook, Inc. and its affiliates. / Copyright (c) Meta Platforms, Inc. and affiliates. |
| npm | readdirp | MIT | Copyright (c) 2012-2019 Thorsten Lorenz, Paul Miller |
| npm | reflect-metadata | Apache-2.0 | Holder unknown. Author credit — Ron Buckton |
| npm | reflect.getprototypeof | MIT | Copyright (c) 2021 ECMAScript Shims |
| npm | regexp.prototype.flags | MIT | Copyright (C) 2014 Jordan Harband |
| npm | require-directory | MIT | Copyright (c) 2011 Troy Goode |
| npm | require-from-string | MIT | Copyright (c) Vsevolod Strukchinsky (github.com/floatdrop) |
| npm | resolve | MIT | Copyright (c) 2012 James Halliday |
| npm | resolve-cwd | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | resolve-from | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | restore-cursor | MIT | Copyright (c) Sindre Sorhus |
| npm | reusify | MIT | Copyright (c) 2015-2024 Matteo Collina |
| npm | rolldown | MIT | Copyright (c) 2024-present VoidZero Inc. &#38; Contributors |
| npm | router | MIT | Copyright (c) 2013 Roman Shtylman / Copyright (c) 2014-2022 Douglas Christopher Wilson |
| npm | rrweb-cssom | MIT | Copyright (c) Nikita Vasilyev |
| npm | run-parallel | MIT | Copyright (c) Feross Aboukhadijeh |
| npm | rxjs | Apache-2.0 | Copyright (c) 2015-2018 Google, Inc., Netflix, Inc., Microsoft Corp. and contributors |
| npm | safe-array-concat | MIT | Copyright (c) 2023 Jordan Harband |
| npm | safe-push-apply | MIT | Copyright (c) 2024 Jordan Harband |
| npm | safe-regex-test | MIT | Copyright (c) 2022 Jordan Harband |
| npm | safer-buffer | MIT | Copyright (c) 2018 Nikita Skovoroda |
| npm | sass | MIT | Copyright (c) 2016, Google Inc. / Copyright 2012, the Dart project authors. / Copyright 2019, the Dart project authors. / Copyright 2013, the Dart project authors. / Copyright (c) 2013-2021 Brendan Duncan. / Copyright 2015, the Dart project authors. / Copyright 2016, the Dart project authors. / Copyright 2014, the Dart project authors. All rights reserved. / Copyright 2019, the Dart project authors. All rights reserved. / Copyright 2023, the Dart project authors. / Copyright (c) 2018, Jennifer Thakar. / Copyright 2014, the Dart project authors. / Copyright (c) 2021 Kilian Schulte / Copyright 2017, the Dart project authors. All rights reserved. / Copyright 2020, the Dart project authors. / Copyright 2013, Google Inc. / Copyright (c) 2006-2012 The Authors / Copyright 2017, the Dart project authors. / Copyright 2021, the Dart project authors. / Copyright (c) 2017, Anatoly Pulyaevskiy. / Copyright (c) 2015 Michael Bullington / Copyright 2012, the Dart project authors. All rights reserved. / Copyright (c) 2006-2024 Lukas Renggli. / Copyright (c) 2020 Brett Sutton / Copyright (c) 2020 Leo Farias / Copyright 2018, the Dart project authors. / Copyright 2024, the Dart project authors. / Copyright (c) 2006-2026 Lukas Renggli. / Copyright (c) 2014, the Dart project authors. / Copyright (c) 2006, Kirill Simonov. |
| npm | sass-embedded | MIT | Copyright (c) 2019, Google LLC |
| npm | sass-embedded-all-unknown | MIT | Holder unknown. Author credit — Google Inc. |
| npm | sass-embedded-android-arm | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-android-arm64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-android-riscv64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-android-x64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-darwin-arm64 | MIT | Holder unknown. Author credit — Google Inc. |
| npm | sass-embedded-darwin-x64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-arm | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-arm64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-musl-arm | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-musl-arm64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-musl-riscv64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-musl-x64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-riscv64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-linux-x64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-unknown-all | MIT | Holder unknown. Author credit — Google Inc. |
| npm | sass-embedded-win32-arm64 | MIT | Holder unknown (package not installed) |
| npm | sass-embedded-win32-x64 | MIT | Holder unknown (package not installed) |
| npm | saxes | ISC | Holder unknown. Author credit — Louis-Dominique Dubeau |
| npm | semver | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | send | MIT | Copyright (c) 2012 TJ Holowaychuk / Copyright (c) 2014-2022 Douglas Christopher Wilson |
| npm | serve-static | MIT | Copyright (c) 2010 Sencha Inc. / Copyright (c) 2011 LearnBoost / Copyright (c) 2011 TJ Holowaychuk / Copyright (c) 2014-2016 Douglas Christopher Wilson |
| npm | set-function-length | MIT | Copyright (c) Jordan Harband and contributors |
| npm | set-function-name | MIT | Copyright (c) Jordan Harband and contributors |
| npm | set-proto | MIT | Copyright (c) 2024 Jordan Harband |
| npm | setprototypeof | ISC | Copyright (c) 2015, Wes Todd |
| npm | shebang-command | MIT | Copyright (c) Kevin Mårtensson (github.com/kevva) |
| npm | shebang-regex | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | side-channel | MIT | Copyright (c) 2019 Jordan Harband |
| npm | side-channel-list | MIT | Copyright (c) 2024 Jordan Harband |
| npm | side-channel-map | MIT | Copyright (c) 2024 Jordan Harband |
| npm | side-channel-weakmap | MIT | Copyright (c) 2019 Jordan Harband |
| npm | signal-exit | ISC | Copyright (c) 2015, Contributors / Copyright (c) 2015-2023 Benjamin Coe, Isaac Z. Schlueter, and Contributors |
| npm | slash | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | slice-ansi | MIT | Copyright (c) DC / Copyright (c) Sindre Sorhus |
| npm | source-map | BSD-3-Clause | Copyright (c) 2009-2011, Mozilla Foundation and contributors |
| npm | source-map-js | BSD-3-Clause | Copyright (c) 2009-2011, Mozilla Foundation and contributors |
| npm | source-map-support | MIT | Copyright (c) 2014 Evan Wallace |
| npm | sprintf-js | BSD-3-Clause | Copyright (c) 2007-2014, Alexandru Marasteanu |
| npm | stack-utils | MIT | Copyright (c) 2016-2022 Isaac Z. Schlueter, James Talmage (github.com/jamestalmage), and Contributors |
| npm | statuses | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2016 Douglas Christopher Wilson |
| npm | stdin-discarder | MIT | Copyright (c) Sindre Sorhus |
| npm | stop-iteration-iterator | MIT | Copyright (c) 2023 Jordan Harband |
| npm | string-length | MIT | Copyright (c) Sindre Sorhus |
| npm | string-width | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | string.prototype.trim | MIT | Copyright (c) 2015 Jordan Harband |
| npm | string.prototype.trimend | MIT | Copyright (c) 2017 Khaled Al-Ansari |
| npm | string.prototype.trimstart | MIT | Copyright (c) 2017 Khaled Al-Ansari |
| npm | strip-ansi | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | strip-bom | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | strip-final-newline | MIT | Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | strip-json-comments | MIT | Copyright (c) Sindre Sorhus |
| npm | stylelint | MIT | Copyright (c) 2015 - present Maxime Thirouin, David Clark &#38; Richard Hallows |
| npm | stylelint-config-recommended | MIT | Copyright (c) 2018 - present stylelint |
| npm | stylelint-config-recommended-scss | MIT | Copyright (c) 2016 Krister Kari |
| npm | stylelint-config-standard | MIT | Copyright (c) 2015 - present stylelint authors |
| npm | stylelint-config-standard-scss | MIT | Copyright (c) 2021 Present stylelint-scss authors |
| npm | stylelint-scss | MIT | Copyright (c) 2016 Krister Kari |
| npm | supports-color | MIT | Copyright (c) Sindre Sorhus / Copyright (c) Sindre Sorhus (sindresorhus.com) |
| npm | supports-hyperlinks | MIT | Copyright (c) Sindre Sorhus / Copyright (c) James Talmage |
| npm | supports-preserve-symlinks-flag | MIT | Copyright (c) 2022 Inspect JS |
| npm | svg-tags | MIT | Copyright (c) 2014 Athan Reines. |
| npm | symbol-tree | MIT | Copyright (c) 2015 Joris van der Wel |
| npm | sync-child-process | MIT | Copyright (c) 2024, Google LLC |
| npm | sync-message-port | MIT | Copyright (c) 2024, Google LLC |
| npm | synckit | MIT | Copyright (c) 2021 UnTS |
| npm | table | BSD-3-Clause | Copyright (c) 2018, Gajus Kuizinas |
| npm | tailwindcss | MIT | Copyright (c) Tailwind Labs, Inc. |
| npm | tapable | MIT | Copyright JS Foundation and other contributors |
| npm | tar | BlueOak-1.0.0 | Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | test-exclude | ISC | Copyright (c) 2016, Contributors |
| npm | tinyglobby | MIT | Copyright (c) 2024 Madeline Gurriarán |
| npm | tldts | MIT | Copyright (c) 2017 Thomas Parisot, 2018 Rémi Berson |
| npm | tldts-core | MIT | Copyright (c) 2017 Thomas Parisot, 2018 Rémi Berson |
| npm | to-regex-range | MIT | Copyright (c) 2015-present, Jon Schlinkert. |
| npm | toidentifier | MIT | Copyright (c) 2016 Douglas Christopher Wilson |
| npm | tough-cookie | BSD-3-Clause | Copyright (c) 2015, Salesforce.com, Inc. |
| npm | tr46 | MIT | Copyright (c) Sebastian Mayr |
| npm | ts-api-utils | MIT | Holder unknown. Author credit — JoshuaKGoldberg |
| npm | ts-jest | MIT | Holder unknown. Author credit — Kulshekhar Kabra |
| npm | tsconfig-paths | MIT | Copyright (c) 2016 Jonas Kello |
| npm | tslib | 0BSD | Copyright (c) Microsoft Corporation. |
| npm | type-check | MIT | Copyright (c) George Zahariev |
| npm | type-detect | MIT | Copyright (c) 2013 Jake Luer |
| npm | type-fest | (MIT OR CC0-1.0) | Copyright (c) Sindre Sorhus (https:/sindresorhus.com) / Copyright (c) Sindre Sorhus |
| npm | type-is | MIT | Copyright (c) 2014 Jonathan Ong / Copyright (c) 2014-2015 Douglas Christopher Wilson |
| npm | typed-array-buffer | MIT | Copyright (c) 2023 Jordan Harband |
| npm | typed-array-byte-length | MIT | Copyright (c) 2020 Inspect JS |
| npm | typed-array-byte-offset | MIT | Copyright (c) 2020 Inspect JS |
| npm | typed-array-length | MIT | Copyright (c) 2020 Inspect JS |
| npm | typescript | Apache-2.0 | Holder unknown. Author credit — Microsoft Corp. |
| npm | typescript-eslint | MIT | Copyright (c) 2019 typescript-eslint and other contributors |
| npm | uglify-js | BSD-2-Clause | Copyright 2012-2024 (c) Mihai Bazon |
| npm | unbox-primitive | MIT | Copyright (c) 2019 Jordan Harband |
| npm | undici | MIT | Copyright (c) Matteo Collina and Undici contributors |
| npm | undici-types | MIT | Copyright (c) Matteo Collina and Undici contributors |
| npm | unicorn-magic | MIT | Copyright (c) Sindre Sorhus |
| npm | unpipe | MIT | Copyright (c) 2015 Douglas Christopher Wilson |
| npm | unrs-resolver | MIT | Holder unknown (no named credit in metadata) |
| npm | update-browserslist-db | MIT | Copyright 2022 Andrey Sitnik and other contributors |
| npm | uri-js | BSD-2-Clause | Copyright 2011 Gary Court. All rights reserved. |
| npm | util-deprecate | MIT | Copyright (c) 2014 Nathan Rajlich |
| npm | v8-to-istanbul | ISC | Copyright (c) 2017, Contributors |
| npm | validate-npm-package-name | ISC | Copyright (c) 2015, npm, Inc |
| npm | varint | MIT | Holder unknown. Author credit — Chris Dickinson |
| npm | vary | MIT | Copyright (c) 2014-2017 Douglas Christopher Wilson |
| npm | verkit | MIT | Copyright © 2026-PRESENT Kevin Deng |
| npm | vite | MIT | Copyright (c) 2019-present, VoidZero Inc. and Vite contributors |
| npm | w3c-xmlserializer | MIT | Copyright © Sebastian Mayr |
| npm | weak-lru-cache | MIT | Holder unknown. Author credit — Kris Zyp |
| npm | webidl-conversions | BSD-2-Clause | Copyright (c) 2014, Domenic Denicola |
| npm | whatwg-encoding | MIT | Copyright © Domenic Denicola |
| npm | whatwg-mimetype | MIT | Copyright © Domenic Denicola |
| npm | whatwg-url | MIT | Copyright (c) Sebastian Mayr |
| npm | which | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | which-boxed-primitive | MIT | Copyright (c) 2019 Jordan Harband |
| npm | which-builtin-type | MIT | Copyright (c) 2020 ECMAScript Shims |
| npm | which-collection | MIT | Copyright (c) 2019 Inspect JS |
| npm | which-typed-array | MIT | Copyright (c) 2015 Jordan Harband |
| npm | word-wrap | MIT | Copyright (c) 2014-2016, Jon Schlinkert |
| npm | wordwrap | MIT | Holder unknown. Author credit — James Halliday |
| npm | wrap-ansi | MIT | Copyright (c) Sindre Sorhus |
| npm | wrappy | ISC | Copyright (c) Isaac Z. Schlueter and Contributors |
| npm | write-file-atomic | ISC | Copyright (c) 2015, Rebecca Turner |
| npm | ws | MIT | Copyright (c) 2011 Einar Otto Stangvik / Copyright (c) 2013 Arnout Kazemier and contributors / Copyright (c) 2016 Luigi Pinca and contributors |
| npm | xhr2 | MIT | Copyright (c) 2013 Victor Costan |
| npm | xml-name-validator | Apache-2.0 | Holder unknown. Author credit — Domenic Denicola |
| npm | xmlchars | MIT | Copyright Louis-Dominique Dubeau and contributors to xmlchars |
| npm | xxhash-wasm | MIT | Copyright © 2017 Michael Jungo |
| npm | y18n | ISC | Copyright (c) 2015, Contributors |
| npm | yallist | BlueOak-1.0.0 / ISC | Copyright (c) Isaac Z. Schlueter and Contributors / Holder unknown. Author credit — Isaac Z. Schlueter |
| npm | yargs | MIT | Copyright 2010 James Halliday Modified work Copyright 2014 Contributors |
| npm | yargs-parser | ISC | Copyright (c) 2016, Contributors |
| npm | yocto-queue | MIT | Copyright (c) Sindre Sorhus |
| npm | yoctocolors | MIT | Copyright (c) Sindre Sorhus |
| npm | zod | MIT | Copyright (c) 2025 Colin McDonnell |
