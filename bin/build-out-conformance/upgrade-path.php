<?php

// Upgrade path of a build-out (conformance run, #1146). Run from the build-out's backend/ directory with the environment of
// bin/build-out-conformance.sh (APP_ENV=dev, a throwaway SQLite database).
//   php upgrade-path.php seed-old   store the settings row the way the starter seeded it before the build-out fixes:
//                                   seven languages, default en, the starter theme seeds #0f766e #b45309 #4f46e5
//   php upgrade-path.php synced     after app:settings:sync-locales and app:settings:reset-starter-theme: the build-out's five
//                                   languages and default, no starter theme seed, the site name untouched
//   php upgrade-path.php loaded     after app:fixtures acme-shop: the home page of the content set is designated
// seed-old also switches the build-out's module on (R-42-13); the other modes require that this choice of the operator is
// still stored: no upgrade command and no content load may change it.
declare(strict_types=1);

use App\Core\Shared\Domain\ModuleState;
use App\Core\Site\Domain\Settings;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require getcwd() . '/vendor/autoload.php';
new Dotenv()->bootEnv(getcwd() . '/.env');
$kernel = new Kernel((string) $_SERVER['APP_ENV'], (bool) $_SERVER['APP_DEBUG']);
$kernel->boot();
$doctrine = $kernel->getContainer()->get('doctrine');
$em = $doctrine->getManager();
$mode = $argv[1] ?? '';

$fail = static function (string $message): never {
    fwrite(\STDERR, "FAIL upgrade path: $message\n");

    exit(1);
};
$module = 'project_services';
$moduleStaysOn = static function () use ($em, $fail, $module): void {
    if (true !== $em->find(ModuleState::class, $module)?->active) {
        $fail("the module $module is no longer switched on: the operator's choice was lost");
    }
};

if ('seed-old' === $mode) {
    $em->persist(new Settings('Basic Demo', 'en', ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'Europe/Berlin', '#0f766e', '#b45309', '#4f46e5', null));
    $em->persist(new ModuleState($module, true, new DateTimeImmutable()));
    $em->flush();
    echo "seeded the old row: 7 languages, default en, starter theme seeds; $module switched on\n";
} elseif ('synced' === $mode) {
    $row = $em->find(Settings::class, 1) ?? $fail('no settings row');
    $locales = $row->locales;
    $expected = $kernel->getContainer()->getParameter('app.locales');

    if (!\is_array($expected)) {
        $fail('app.locales is not an array');
    }
    sort($locales);
    sort($expected);

    if ($expected !== $locales) {
        $fail('locales do not match app.locales after sync-locales');
    }

    if ('de' !== $row->defaultLocale) {
        $fail("default locale is {$row->defaultLocale}, expected de (sync-locales)");
    }

    if (null !== $row->themePrimary || null !== $row->themeSecondary || null !== $row->themeTertiary) {
        $fail('a starter theme seed is still set (reset-starter-theme)');
    }

    if ('Basic Demo' !== $row->siteName) {
        $fail("the site name changed to {$row->siteName}; the commands must touch nothing else");
    }
    $moduleStaysOn();
    echo 'synced: ' . implode(',', $locales) . ", default de, no theme seed, site name untouched, $module still on\n";
} elseif ('loaded' === $mode) {
    $connection = $em->getConnection();
    $home = $connection->fetchOne('SELECT home_page_id FROM settings WHERE id = 1');

    if (!\is_string($home) && !\is_int($home)) {
        $fail('the content set designated no home page');
    }
    $slugs = (string) $connection->fetchOne('SELECT slugs FROM managed_page WHERE id = ?', [$home]);

    if (!str_contains($slugs, '"slug":"start"')) {
        $fail('the designated home page is not the start page of the content set');
    }
    $moduleStaysOn();
    echo "loaded: home page is the start page of the content set, $module still on\n";
} else {
    $fail('unknown mode');
}
