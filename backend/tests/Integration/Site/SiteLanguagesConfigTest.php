<?php

declare(strict_types=1);

namespace App\Tests\Integration\Site;

use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

/**
 * Guard against drift (#1022): the backend (`app.locales`, `app.default_locale`) and the public app
 * (`SITE_LOCALES`, `SITE_DEFAULT_LOCALE` in frontend/libs/project/site.ts) must name the same languages.
 *
 * It reads the configured languages from the files (config/project/services.yaml, else the starter defaults in
 * config/services.yaml), not from the container: the test environment pins the starter languages (config/pins/test.yaml,
 * #1091), so the container would not show what a build-out configured.
 */
final class SiteLanguagesConfigTest extends TestCase
{
    public function testBackendAndFrontendConfigureTheSameLanguages(): void
    {
        $backendDir = \dirname(__DIR__, 3);
        $site = file_get_contents(\dirname($backendDir) . '/frontend/libs/project/site.ts');
        self::assertIsString($site);
        self::assertSame(1, preg_match('/SITE_LOCALES[^=]*=\s*\[([^\]]*)\]/', $site, $locales), 'SITE_LOCALES not found in site.ts');
        self::assertSame(1, preg_match("/SITE_DEFAULT_LOCALE[^=]*=\s*'([a-z]{2})'/", $site, $default), 'SITE_DEFAULT_LOCALE not found in site.ts');
        preg_match_all("/'([a-z]{2})'/", $locales[1] ?? '', $codes);
        $frontend = $codes[1];
        [$backend, $backendDefault] = $this->configured($backendDir);
        sort($frontend);
        sort($backend);

        self::assertSame($frontend, $backend, 'frontend/libs/project/site.ts and app.locales (backend/config/project/services.yaml) differ.');
        self::assertSame($default[1] ?? '', $backendDefault, 'The default languages differ.');
    }

    /** @return array{list<string>, string} the languages and the default as the project file, else the starter, sets them */
    private function configured(string $backendDir): array
    {
        $starter = Yaml::parseFile($backendDir . '/config/services.yaml')['parameters'];
        $project = is_file($backendDir . '/config/project/services.yaml') ? (Yaml::parseFile($backendDir . '/config/project/services.yaml')['parameters'] ?? []) : [];
        $locales = $project['app.locales'] ?? json_decode($starter['env(APP_LOCALES)'], true, 512, \JSON_THROW_ON_ERROR);
        $default = $project['app.default_locale'] ?? $starter['app.default_locale'];
        self::assertIsArray($locales);
        self::assertIsString($default);

        return [array_values($locales), $default];
    }
}
