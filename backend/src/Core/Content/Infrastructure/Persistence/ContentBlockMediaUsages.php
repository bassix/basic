<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockMediaReferences;
use App\Core\Content\Application\ContentModel;
use App\Core\Media\Application\MediaUsageProvider;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** Unused contents still protect their assets; N5b will give their plain labels a content-detail target. */
final readonly class ContentBlockMediaUsages implements MediaUsageProvider
{
    public function __construct(private ContentModel $model, private Connection $db, private BlockMediaReferences $references, private EditorReads $read, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        if ('v4' !== $this->model->value || ($permittedOnly && !$this->authorization->isGranted('content.read'))) {
            return [];
        }
        $ids = $this->references->contentIds($assetId);

        if ([] === $ids) {
            return [];
        }
        $owned = array_map(strval(...), $this->db->fetchFirstColumn('SELECT id FROM content WHERE id IN (?)', [$ids], [ArrayParameterType::STRING]));
        $summaries = $this->read->summaries(array_values($owned), interfaceLanguage: $permittedOnly);
        $items = [];
        $linked = [];

        foreach ($summaries as $id => $summary) {
            if (!$permittedOnly) {
                $items[] = ['type' => 'content', 'id' => $id, 'label' => hash('sha256', json_encode($summary, \JSON_THROW_ON_ERROR)), 'href' => null];

                continue;
            }
            $uses = $summary['usedOn'];

            if ([] === $uses) {
                $items[] = ['type' => 'content', 'id' => $id, 'label' => (string) $summary['name'], 'href' => null];

                continue;
            }

            if (!$this->authorization->isGranted('page.read')) {
                continue;
            }

            foreach ($uses as $use) {
                $pageId = $use['pageId'];
                $linked[$pageId] = ['type' => 'page', 'id' => $pageId, 'label' => $use['title'], 'href' => '/admin/content/pages/' . $pageId];
            }
        }

        return [...$items, ...array_values($linked)];
    }
}
