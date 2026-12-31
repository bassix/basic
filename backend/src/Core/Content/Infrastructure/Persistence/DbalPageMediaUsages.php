<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** Working teasers and snapshots still referenced by a language state must survive unconfirmed deletion. */
final readonly class DbalPageMediaUsages implements MediaUsageProvider
{
    public function __construct(private Connection $db, private ContentModel $model, private AuthorizationCheckerInterface $authorization, private SiteBrandReader $site, private RequestStack $requests)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        if ('v4' !== $this->model->value || ($permittedOnly && !$this->authorization->isGranted('page.read'))) {
            return [];
        }
        $references = [];

        foreach ($this->db->fetchAllAssociative('SELECT id, version FROM page WHERE teaser_media_id = ?', [$assetId]) as $page) {
            $references[(string) $page['id']][] = 'working:' . $page['version'];
        }

        foreach ($this->db->fetchAllAssociative('SELECT s.id, s.page_id FROM page_snapshot s JOIN page_language_state l ON l.page_id = s.page_id AND l.locale = s.locale AND (l.draft_snapshot_id = s.id OR l.published_snapshot_id = s.id) WHERE s.teaser_media_id = ?', [$assetId]) as $snapshot) {
            $references[(string) $snapshot['page_id']][] = (string) $snapshot['id'];
        }

        if ([] === $references) {
            return [];
        }
        $default = ($this->site)()->defaultLocale ?? '';
        $locale = $this->requests->getCurrentRequest()?->query->getString('locale', $default) ?? $default;
        $titles = [];

        foreach ($this->db->fetchAllAssociative('SELECT page_id, locale, title FROM page_translation WHERE page_id IN (?) ORDER BY locale', [array_keys($references)], [ArrayParameterType::STRING]) as $translation) {
            $titles[(string) $translation['page_id']][(string) $translation['locale']] = (string) $translation['title'];
        }
        ksort($references);
        $items = [];

        foreach ($references as $id => $sources) {
            $labels = $titles[$id] ?? [];
            $label = array_find([$labels[$locale] ?? '', $labels[$default] ?? '', ...array_values($labels)], static fn (string $value): bool => '' !== trim($value)) ?? 'Untitled page';
            sort($sources);
            $items[] = ['type' => 'page', 'id' => $id, 'label' => $permittedOnly ? $label : hash('sha256', json_encode($sources, \JSON_THROW_ON_ERROR)), 'href' => '/admin/content/pages/' . $id];
        }

        return $items;
    }
}
