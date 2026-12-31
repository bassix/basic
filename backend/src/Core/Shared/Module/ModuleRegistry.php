<?php

declare(strict_types=1);

namespace App\Core\Shared\Module;

final class ModuleRegistry
{
    public const string WEBSITE = 'website';

    public const string ADMIN = 'admin';

    public const string CONTACT = 'contact';

    public const string COMMENTS = 'comments';

    public const string MEDIA = 'media';

    public const string STATISTICS = 'statistics';

    public const string CUSTOMERS = 'customers';

    public const string EMAIL = 'email';

    public const string PAGES = 'pages';

    public const string BLOG = 'blog';

    public const string NEWSLETTER = 'newsletter';

    public const string CUSTOMER_ACCOUNT = 'customer_account';

    /** @var array<string, StarterModule>|null */
    private static ?array $modules = null;

    /** Use the compiled application's tagged services for requests and workers. */
    public static function initialize(ModuleCollection $collection): void
    {
        self::$modules = $collection->all();
    }

    /** @return array<string, StarterModule> */
    public static function all(): array
    {
        return self::$modules ??= ModuleCollection::standalone()->all();
    }

    /** @return list<string> Website API order, independent of the Modules screen. */
    public static function publicIds(): array
    {
        $modules = array_filter(self::all(), static fn (StarterModule $module): bool => false !== $module->public);
        uasort($modules, static fn (StarterModule $a, StarterModule $b): int => $a->public <=> $b->public);

        return array_keys($modules);
    }

    /** @return array<string, StarterModule> Settings in the published API order, independent of the Modules screen. */
    public static function settings(): array
    {
        $modules = array_filter(self::all(), static fn (StarterModule $module): bool => null !== $module->settingsRead || null !== $module->settingsWrite);
        uasort($modules, static fn (StarterModule $a, StarterModule $b): int => $a->settingsPosition <=> $b->settingsPosition);

        return $modules;
    }

    /**
     * @param array<string, StarterModule> $modules
     * @param list<string>                 $active
     * @param list<string>                 $permissions
     *
     * @return list<array{id:string, position:int, label:string, page:string, permission:string}>
     */
    public static function accountEntries(array $modules, array $active, array $permissions): array
    {
        $entries = [];

        foreach ($modules as $id => $module) {
            $entry = $module->accountEntry;

            if (null !== $entry && in_array($id, $active, true) && in_array($entry['permission'], $permissions, true)) {
                $entries[] = $entry;
            }
        }
        usort($entries, static fn (array $a, array $b): int => [$a['position'], $a['id']] <=> [$b['position'], $b['id']]);

        return $entries;
    }
}
