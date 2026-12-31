<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use App\Core\Shared\Application\ProjectNamespace;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Shared\Presentation\Api\ModuleSettingsController;
use App\Core\Shared\Presentation\Api\ModuleSettingsRoutesLoader;
use App\Tests\Functional\Shared\DisabledLanguageTest;
use App\Tests\Support\AllTables;
use App\Tests\Support\ContentV4Kernel;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Finder\Finder;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Routing\Route;
use Symfony\Component\Routing\RouteCollection;
use Symfony\Component\Routing\RouterInterface;

final class LocalizedWriterRegistryTest extends KernelTestCase
{
    use AllTables;

    /** The writers of a build-out, see docs/extension-points/project-modules.md. */
    private const string PROJECT_LIST = __DIR__ . '/../Project/localized-writers.txt';

    private const array SCENARIOS = [
        'campaign' => [
            'POST newsletter/campaigns', 'POST newsletter/campaigns/preview',
            'POST newsletter/campaigns/{id}/cancel', 'POST newsletter/campaigns/{id}/duplicate',
            'POST newsletter/campaigns/{id}/pause', 'POST newsletter/campaigns/{id}/resume',
            'POST newsletter/campaigns/{id}/retry', 'POST newsletter/campaigns/{id}/schedule',
            'POST newsletter/campaigns/{id}/test', 'PUT newsletter/campaigns/{id}', 'newsletter_campaign',
            'newsletter_campaign.content', 'newsletter_campaign.target', 'newsletter_campaign_recipient',
        ],
        'notice, noticeContent, noticeLegal' => [
            'PATCH settings/content', 'PATCH settings/legal',
            'PUT settings/content', 'settings', 'settings.cookieNoticeTexts',
        ],
        'categories' => [
            'POST blog/categories', 'PUT blog/categories/{id}', 'blog_term', 'blog_term_translation',
            'blog_term_translation.id', 'blog_term_translation.kind', 'blog_term_translation.locale',
            'blog_term_translation.name', 'blog_term_translation.parentScope', 'blog_term_translation.slug',
            'blog_term_translation.termId',
        ],
        'tags' => [
            'POST blog/tags', 'PUT blog/tags/{id}',
        ],
        'post, page' => [
            'POST blog/posts', 'PUT blog/posts/{id}', 'blog_post', 'blog_post_translation',
            'blog_post_translation.bodyMarkdown', 'blog_post_translation.excerpt', 'blog_post_translation.id',
            'blog_post_translation.locale', 'blog_post_translation.metaDescription',
            'blog_post_translation.nofollow', 'blog_post_translation.noindex', 'blog_post_translation.postId',
            'blog_post_translation.searchText', 'blog_post_translation.seoTitle', 'blog_post_translation.slug',
            'blog_post_translation.teaserCaption', 'blog_post_translation.title',
        ],
        'taxonomy root' => [
            'POST blog/category-roots', 'PUT blog/category-roots/{key}', 'tree_root', 'tree_root.labels',
        ],
        'navigation root, structure root' => [
            'v3 POST navigation/roots', 'v3 PUT navigation/roots/{key}', 'v4 POST structure/roots',
            'v4 PUT structure/roots/{key}',
        ],
        'navigation' => [
            'navigation_entry', 'navigation_entry.address', 'navigation_entry.labels', 'v3 POST navigation',
            'v3 PUT navigation/{id}',
        ],
        'legacy group, group, listing, managed, link' => [
            'managed_page', 'managed_page.labels', 'managed_page.slugs', 'v3 POST pages', 'v3 PUT pages/{id}',
        ],
        'structure' => [
            'v4 POST structure', 'v4 PUT structure/{id}',
        ],
        'list' => [
            'DELETE newsletter/lists/{id}', 'POST newsletter/lists', 'PUT newsletter/lists/{id}', 'newsletter_list', 'newsletter_list.names',
        ],
        'legacy blocks, blocks' => [
            'content', 'content_block', 'content_block_text', 'v4 POST contents', 'v4 PUT contents/{id}',
        ],
        'copy'                  => ['v4 POST contents/{id}/copy'],
        'legacy states, states' => [
            'POST blog/posts/{id}/publish', 'POST blog/posts/{id}/withdraw',
            'POST content/{id}/languages/{locale}/state', 'content_language_state', 'content_snapshot',
            'page', 'page_content', 'page_language_state', 'page_public_content', 'page_snapshot', 'page_translation',
            'v4 POST pages', 'v4 POST pages/{id}/languages/{locale}/state', 'v4 PUT pages/{id}',
        ],
        'mail' => [
            'PUT mail-account', 'mail_account', 'mail_account.signature',
        ],
        'media' => [
            'DELETE media/{id}', 'PATCH media/{id}', 'POST media', 'POST media/bulk', 'POST media/bulk-delete',
            'POST media/bulk-move', 'POST media/bulk-name', 'POST media/bulk-restore', 'POST media/bulk-trash',
            'POST media/{id}/regenerate', 'POST media/{id}/restore',
            'POST media/{id}/trash', 'media_asset', 'media_asset.alt', 'media_asset.caption',
            'media_asset.regeneration', 'media_asset.releaseEvidence', 'media_asset.releasedVariants',
            'media_asset.title', 'media_asset.variants',
        ],
    ];

    private const array ACTIONS = [
        'states copy page'            => ['v4 POST pages/{id}/copy'],
        'legacy overwrite, overwrite' => [
            'content_setting', 'content_upgrade_item', 'fixture_load', 'greeting_names',
        ],
        'categories lifecycle, tags lifecycle, tags alias conflict, blog/categories promotion, blog/tags merge' => [
            'DELETE blog/categories/{id}', 'DELETE blog/tags/{id}', 'POST blog/categories/reorder',
            'POST blog/categories/{id}/restore', 'POST blog/categories/{id}/trash', 'POST blog/category-roots/reorder',
            'POST blog/category-roots/{key}/remove', 'POST blog/tags/{id}/merge', 'POST blog/tags/{id}/restore',
            'POST blog/tags/{id}/trash', 'blog_term_alias', 'blog_term_alias.locale',
        ],
        'legacy states restore, post history' => [
            'DELETE blog/posts/{id}', 'POST blog/posts/{id}/restore', 'POST blog/posts/{id}/trash',
        ],
        'media release'                                 => ['POST media/{id}/release', 'POST media/bulk-release'],
        'states bulk contents, states restore contents' => [
            'v4 POST contents/bulk', 'v4 DELETE contents/{id}', 'v4 POST contents/{id}/restore', 'v4 POST contents/{id}/trash',
        ],
        'states restore, states bulk pages, states bulk conflict' => [
            'v4 DELETE pages/{id}', 'v4 POST pages/{id}/restore', 'v4 POST pages/{id}/trash', 'v4 POST pages/bulk', 'page_path',
        ],
        'pages root removal, pages relocate, pages safe move, pages parent address, structure relocate, structure safe move, structure parent address' => [
            'DELETE content/{id}/placements/{entryId}', 'POST content/{id}/placements', 'v3 DELETE pages/{id}',
            'public_address', 'public_address.locale', 'tree_node', 'v3 DELETE navigation/{id}', 'v3 POST navigation/roots/reorder',
            'v3 POST navigation/roots/{key}/remove', 'v3 POST navigation/{id}/move', 'v3 POST pages/{id}/move',
            'v4 DELETE structure/{id}', 'v4 POST structure/roots/reorder', 'v4 POST structure/roots/{key}/remove', 'v4 POST structure/{id}/move',
        ],
    ];

    // The discovery query includes all mutations, tables and JSON fields. These entries never
    // replace a collection of translations. Keep each reason reviewable and check every entry.
    private const array NON_LOCALIZED = [
        '#2274 Preview only, no write' => [
            'POST blog/blocks-preview', 'POST blog/preview', 'POST contact-requests/{id}/reply-preview',
            'POST legal/preview', 'POST pages/preview', 'v4 POST structure/preview', 'v4 POST pages/bulk/publication-check',
        ],
        '#2274 Single legal revision addressed by locale or ID' => [
            'POST legal/revisions/{id}/publish', 'POST legal/{kind}/{locale}/drafts', 'PUT legal/revisions/{id}',
            'legal_revision', 'legal_revision.locale',
        ],
        '#2274 Consent and subscriber locale selections, memberships and criteria' => [
            'DELETE newsletter/segments/{id}', 'DELETE newsletter/subscribers/{id}', 'POST newsletter/imports',
            'POST newsletter/segments', 'POST newsletter/subscribers', 'POST newsletter/subscribers/bulk-lists',
            'POST newsletter/subscribers/{id}/block', 'POST newsletter/subscribers/{id}/restore',
            'POST newsletter/subscribers/{id}/trash', 'PUT newsletter/segments/{id}',
            'PUT newsletter/subscribers/{id}/lists', 'newsletter_consent', 'newsletter_consent.locale',
            'newsletter_erasure', 'newsletter_list_member', 'newsletter_segment', 'newsletter_segment.criteria',
            'newsletter_subscriber', 'newsletter_subscriber.locale',
        ],
        '#2905 Directory and Identity operations only write scalar customer data and locale preferences' => [
            'DELETE customer-records/{id}',
            'DELETE customer-records/{id}/addresses/{addressId}',
            'DELETE customer-records/{id}/contacts/{contactId}',
            'DELETE customer-records/{id}/persons/{personId}',
            'DELETE legacy-customers/{id}',
            'PATCH customer-records/{id}',
            'PATCH customer-records/{id}/addresses/{addressId}',
            'PATCH customer-records/{id}/contacts/{contactId}',
            'PATCH customer-records/{id}/persons/{personId}',
            'PATCH legacy-customers/{id}',
            'POST customer-records',
            'POST customer-records/bulk/delete',
            'POST customer-records/bulk/restore',
            'POST customer-records/bulk/trash',
            'POST customer-records/{id}/addresses',
            'POST customer-records/{id}/addresses/{addressId}/default',
            'POST customer-records/{id}/contacts',
            'POST customer-records/{id}/number',
            'POST customer-records/{id}/persons',
            'POST customer-records/{id}/persons/{personId}/main',
            'POST customer-records/{id}/restore',
            'POST customer-records/{id}/trash',
            'POST legacy-customers/bulk/deactivate',
            'POST legacy-customers/bulk/delete',
            'POST legacy-customers/bulk/reactivate',
            'POST legacy-customers/bulk/restore',
            'POST legacy-customers/bulk/trash',
            'POST legacy-customers/{id}/deactivate',
            'POST legacy-customers/{id}/invite',
            'POST legacy-customers/{id}/number',
            'POST legacy-customers/{id}/reactivate',
            'POST legacy-customers/{id}/restore',
            'POST legacy-customers/{id}/trash',
        ],
        '#2066 Address book revisions and postal fields have no translations' => [
            'customer', 'customer_account', 'customer_address', 'customer_contact', 'customer_number', 'customer_number_change', 'customer_number_counter', 'customer_person', 'legacy_customer', 'legacy_customer_address',
        ],
        '#2274 Account, session and profile data with scalar locale preferences' => [
            'DELETE customers/{id}', 'DELETE users/{id}', 'PATCH customers/{id}', 'PATCH users/{id}/profiles',
            'POST customers/bulk/deactivate', 'POST customers/bulk/delete', 'POST customers/bulk/reactivate',
            'POST customers/bulk/restore', 'POST customers/bulk/trash', 'POST customers/invitations',
            'POST customers/{id}/deactivate', 'POST customers/{id}/invite', 'POST customers/{id}/reactivate',
            'POST customers/{id}/restore', 'POST customers/{id}/trash', 'POST users/invitations',
            'POST users/{id}/deactivate', 'POST users/{id}/end-sessions', 'POST users/{id}/invite',
            'POST users/{id}/reactivate', 'POST users/{id}/restore', 'POST users/{id}/revoke-invitation',
            'POST users/{id}/trash', 'app_session', 'customer_session', 'customer_registration', 'app_user', 'app_user.locale', 'app_user.localeChosenAt',
            'app_user.profiles', 'invitation', 'password_reset_request', 'remember_device', 'reset_mail_record',
        ],
        '#2617 Attachment descriptors record the original file name, size and MIME metadata without translations' => [
            'contact_reply.attachments',
        ],
        '#2274 Contact and comment threads in one language per message' => [
            'DELETE contact-requests/{id}', 'PATCH contact-requests/{id}', 'PATCH contact-requests/{id}/assignment',
            'POST comments/bulk', 'POST comments/{id}/replies', 'POST contact-requests/{id}/notes',
            'POST contact-requests/{id}/release', 'POST contact-requests/{id}/replies',
            'POST contact-requests/{id}/restore', 'POST contact-requests/{id}/spam',
            'POST contact-requests/{id}/trash', 'contact_activity', 'contact_attachment', 'contact_deletion',
            'contact_import_cursor', 'contact_reply', 'contact_request', 'contact_request.extra',
            'contact_request.locale', 'post_comment', 'post_comment.locale',
        ],
        '#2274 Mail transport checks, delivery, suppression and audit records' => [
            'DELETE mail/newsletter-hold', 'DELETE mail/suppressions/{id}', 'POST mail-account/test-mail',
            'POST mail-account/verify-imap', 'POST mail-account/verify-smtp', 'POST outbox/{id}/archive-retry',
            'POST outbox/{id}/resend', 'mail_account.journal', 'mail_archive', 'mail_bounce_cursor',
            'mail_content_erasure', 'mail_delivery_report', 'mail_event', 'mail_intent', 'mail_intent.payload',
            'mail_newsletter_hold', 'mail_suppression',
        ],
        '#2274 Operator contacts, configuration, folder names and single locale selections' => [
            'DELETE media-folders/{id}', 'PATCH media-folders/{id}', 'POST media-folders',
            'POST media-folders/{id}/move', 'PUT modules/{id}', 'PUT operator', 'PUT settings/identity',
            'PATCH settings/design', 'PATCH settings/form-protection', 'PATCH settings/identity',
            'PATCH settings/security', 'PATCH settings/website', 'PUT settings/security', 'media_folder', 'module_state', 'operators', 'operators.contactPerson',
            'operators.contactRecipients', 'operators.moderationRecipients', 'operators.owner',
            'operators.representatives', 'operators.responsiblePerson', 'operators.systemRecipients',
            'settings.antispamSpamWords', 'settings.defaultLocale', 'settings.locales',
        ],
        '#2074 Non-localized module preferences under content, identity and security permissions' => [
            'PUT modules/{id}/settings', 'PUT modules/{id}/settings', 'PUT modules/{id}/settings',
            'module_settings', 'module_settings.value',
        ],
        '#2084 Erasure does not write localized content' => [
            'POST modules/{id}/data',
        ],
        '#2274 Infrastructure, queues and counters' => [
            'doctrine_migration_versions', 'insights_daily', 'lock_keys', 'messenger_messages', 'rate_limit_states',
        ],
        '#2274 Associations, access groups and catalog revisions, no translated values' => [
            'blog_post.categoryIds', 'blog_post.tagIds', 'blog_post_category', 'blog_post_tag',
            'managed_page.members', 'managed_page_catalog', 'navigation_entry.accessGroups', 'page_category',
            'page_tag', 'tree_key', 'tree_root_catalog',
        ],
    ];

    // Explicit fixture overwrites own all seven media translations, including disabled languages.
    private const array MEDIA_IMPORT_EXEMPTIONS = [
        'Core/Fixtures/DemoMedia.php',
        'Core/Fixtures/QaVolumeMedia.php',
    ];

    public function testOnlyFixtureLoadersImportMediaTranslations(): void
    {
        $callers = [];

        foreach (new Finder()->files()->in(__DIR__ . '/../../src')->name('*.php') as $file) {
            preg_match_all('/(?:->|::)\s*importFixtureMetadata\b/i', $file->getContents(), $matches);

            foreach ($matches[0] as $_) {
                $callers[] = $file->getRelativePathname();
            }
        }
        self::assertEqualsCanonicalizing(self::MEDIA_IMPORT_EXEMPTIONS, $callers);
    }

    public function testEveryPotentialLocalizedWriterHasAScenarioOrReviewedExemption(): void
    {
        $cases = iterator_to_array(DisabledLanguageTest::scenarios());

        foreach (array_keys(self::SCENARIOS) as $group) {
            foreach (explode(', ', $group) as $scenario) {
                foreach (['omit', 'echo', 'empty', 'changed', 'new'] as $mode) {
                    self::assertArrayHasKey($scenario . ' ' . $mode, $cases);
                }
            }
        }

        foreach (array_keys(self::ACTIONS) as $group) {
            foreach (explode(', ', $group) as $scenario) {
                self::assertArrayHasKey($scenario, $cases);
            }
        }

        foreach (array_keys(self::NON_LOCALIZED) as $reason) {
            self::assertMatchesRegularExpression('/^#[1-9]\d+ \S.+$/', $reason);
        }

        // Unqualified operations are shared. The same path can have different writers in the two models.
        $registered = [];
        $project = is_file(self::PROJECT_LIST) ? $this->projectEntries((string) file_get_contents(self::PROJECT_LIST)) : [];

        foreach ([...self::SCENARIOS, ...self::ACTIONS, ...self::NON_LOCALIZED, $project] as $entries) {
            foreach ($entries as $entry) {
                if (1 === preg_match('/^[A-Z]+ /', $entry)) {
                    $registered[] = 'v3 ' . $entry;
                    $registered[] = 'v4 ' . $entry;
                } else {
                    $registered[] = $entry;
                }
            }
        }

        $discovered = [...$this->mutations('v3'), ...$this->mutations('v4')];
        $em = self::getContainer()->get(EntityManagerInterface::class);

        // Audit all tables, including DBAL-only stores which the ORM schema filter normally hides.
        // A JSON map can have any name, and SQLite exposes it as text, so also check mapped fields.
        foreach ($em->getMetadataFactory()->getAllMetadata() as $mapping) {
            foreach ([...$mapping->getFieldNames(), ...$mapping->getAssociationNames()] as $field) {
                if (str_ends_with($mapping->getTableName(), '_translation')
                    || str_starts_with($mapping->getTypeOfField($field) ?? '', 'json')
                    || 1 === preg_match('/locale|language|translation/i', $field)
                ) {
                    $discovered[] = $mapping->getTableName() . '.' . $field;
                }
            }
        }

        self::assertEqualsCanonicalizing($registered, [...$discovered, ...self::allTables($em->getConnection())]);
    }

    /** Only the settings route that the starter generates is known to hold no translations. */
    public function testEveryOtherWriterOfAProjectModuleIsFound(): void
    {
        $modules = ModuleManifest::load(__DIR__ . '/../../config/modules.yaml', __DIR__ . '/../Fixtures/modules-project.yaml');
        $probe = $modules['project_probe'] ?? self::fail('The fixture declares no module.');
        $declared = ['project_probe' => ['settings' => ['open' => ['bool', false]]] + $probe] + $modules;
        $routes = new ModuleSettingsRoutesLoader($declared)->load('module_settings');
        $project = static fn (array $manifest): array => array_values(array_filter(self::writers($routes, $manifest), static fn (string $writer): bool => str_contains($writer, ' project/')));
        self::assertSame([], $project($declared));
        self::assertSame(['PUT project/probe/settings'], $project($modules), 'The manifest decides, not the address.');

        $routes->add('project_probe_entries', new Route('/api/admin/project/probe/entries', methods: ['GET', 'POST']));
        $routes->add('project_probe_own', new Route('/api/admin/project/probe/settings', methods: ['PATCH', 'PUT']));
        self::assertSame(['POST project/probe/entries', 'PATCH project/probe/settings', 'PUT project/probe/settings'], $project($declared));
    }

    public function testAProjectRegistersItsWritersWithAReason(): void
    {
        self::assertSame(
            ['POST project/hours/entries', 'v4 PUT project/hours/entries/{id}', 'project_hours_entry'],
            $this->projectEntries("# Opening hours\n\nPOST project/hours/entries # times only\nv4 PUT project/hours/entries/{id} # times only\nproject_hours_entry # times only\n"),
        );

        foreach (['POST project/hours/entries', 'POST project/hours/entries #', 'PUT pages/{id} # not of the project', 'settings # not of the project'] as $line) {
            try {
                $this->projectEntries($line);
            } catch (\InvalidArgumentException) {
                continue;
            }
            self::fail('Accepted: ' . $line);
        }
    }

    /** @param array<array-key, mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return true === ($options['v4'] ?? false) ? new ContentV4Kernel('test', true) : parent::createKernel($options);
    }

    /** @return list<string> */
    private function mutations(string $model): array
    {
        self::bootKernel(['v4' => 'v4' === $model]);
        $modules = self::getContainer()->getParameter('app.modules');
        self::assertIsArray($modules);

        return array_map(static fn (string $writer): string => $model . ' ' . $writer, self::writers(self::getContainer()->get(RouterInterface::class)->getRouteCollection(), $modules));
    }

    /**
     * @param array<array-key, mixed> $modules the manifest
     *
     * @return list<string>
     */
    private static function writers(RouteCollection $routes, array $modules): array
    {
        $operations = [];
        $prefix = '/api/admin/';
        // ModuleSchema allows switches, numbers and choices, so the settings of a project module hold no translations.
        $generated = array_map(static fn (int|string $id): string => $id . '_settings_write', array_keys(array_filter(
            $modules,
            static fn (mixed $module, int|string $id): bool => null !== ProjectNamespace::nameOf((string) $id) && isset($module['settings']),
            \ARRAY_FILTER_USE_BOTH,
        )));

        foreach ($routes as $name => $route) {
            $path = preg_replace('~\.\{_format\}$~', '', $route->getPath()) ?? $route->getPath();

            if ('/api/admin' !== $path && !str_starts_with($path, $prefix)) {
                continue;
            }

            if (\in_array($name, $generated, true) && ModuleSettingsController::class . '::replace' === $route->getDefault('_controller')) {
                continue;
            }

            foreach ([] === $route->getMethods() ? ['ANY'] : $route->getMethods() as $method) {
                if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'], true)) {
                    $operations[] = $method . ' ' . substr($path, \strlen($prefix));
                }
            }
        }

        return $operations;
    }

    /**
     * One writing route, table or field of a project module per line, then # and why its languages are safe.
     *
     * @return list<string>
     */
    private function projectEntries(string $list): array
    {
        $entries = [];

        foreach (explode("\n", $list) as $line) {
            $line = trim($line);

            if ('' === $line || str_starts_with($line, '#')) {
                continue;
            }

            if (1 !== preg_match('~^((?:v[34] )?[A-Z]+ project/\S+|project_\S+)\s+#\s*\S~', $line, $match)) {
                throw new \InvalidArgumentException('Not a writer of a project module with its reason: ' . $line);
            }
            $entries[] = $match[1];
        }

        return $entries;
    }
}
