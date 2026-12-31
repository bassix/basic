<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\Settings;

/**
 * Shows, clears or sets the designated home Page of the existing settings row (#1181, `app:settings:home`) through the
 * domain rule `Settings::changeHome()`. A designated Page must exist and be a managed Page; with `$dryRun` nothing is stored.
 */
final readonly class DesignateHome
{
    public const string MISSING = 'missing';

    public const string UNKNOWN_PAGE = 'unknown_page';

    public const string SHOWN = 'shown';

    public const string UNCHANGED = 'unchanged';

    public const string CHANGED = 'changed';

    public function __construct(private SiteRepository $site, private PageStore $pages, private PageRoutes $routes)
    {
    }

    /**
     * @param bool    $clear remove the designation
     * @param ?string $page  Page id to designate; with `$clear` false and this null the current state is only reported
     *
     * @return array{status: string, from: ?string, to: ?string, fromPaths: array<string, string>, toPaths: array<string, string>}
     */
    public function __invoke(bool $clear, ?string $page, bool $dryRun): array
    {
        $settings = $this->site->settings();

        if (!$settings instanceof Settings) {
            return ['status' => self::MISSING, 'from' => null, 'to' => null, 'fromPaths' => [], 'toPaths' => []];
        }
        $from = $settings->homePageId;
        $paths = $this->routes->paths();

        if (!$clear && null === $page) {
            return ['status' => self::SHOWN, 'from' => $from, 'to' => $from, 'fromPaths' => $this->pathsOf($from, $paths), 'toPaths' => $this->pathsOf($from, $paths)];
        }

        if (null !== $page && !$this->pages->get($page) instanceof ManagedPage) {
            return ['status' => self::UNKNOWN_PAGE, 'from' => $from, 'to' => $page, 'fromPaths' => $this->pathsOf($from, $paths), 'toPaths' => []];
        }
        $to = $clear ? null : $page;
        $result = ['from' => $from, 'to' => $to, 'fromPaths' => $this->pathsOf($from, $paths), 'toPaths' => $this->pathsOf($to, $paths)];

        if ($from === $to) {
            return ['status' => self::UNCHANGED, ...$result];
        }

        if (!$dryRun) {
            $settings->changeHome($to);
            $this->site->saveSettings($settings);
        }

        return ['status' => self::CHANGED, ...$result];
    }

    /**
     * @param array<string, array<string, string>> $paths
     *
     * @return array<string, string>
     */
    private function pathsOf(?string $pageId, array $paths): array
    {
        return null === $pageId ? [] : ($paths[$pageId] ?? []);
    }
}
