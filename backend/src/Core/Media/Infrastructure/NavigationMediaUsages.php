<?php

declare(strict_types=1);

namespace App\Core\Media\Infrastructure;

use App\Core\Media\Application\MediaUsageProvider;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

final readonly class NavigationMediaUsages implements MediaUsageProvider
{
    public function __construct(private Connection $db, #[Autowire('%app.content_model%')] private string $model, private AuthorizationCheckerInterface $authorization, private RequestStack $requests)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        if ($permittedOnly && !$this->authorization->isGranted('v4' === $this->model ? 'structure.read' : 'navigation.write')) {
            return [];
        }
        $locale = $this->requests->getCurrentRequest()?->query->getString('locale', 'en') ?? 'en';
        $items = [];

        foreach ($this->db->fetchAllAssociative("SELECT id, labels FROM navigation_entry WHERE target_type = 'link' AND LOWER(target_value) = ? ORDER BY id", ['media:' . strtolower($assetId)], [Types::STRING]) as $row) {
            $labels = json_decode((string) $row['labels'], true, 4, \JSON_THROW_ON_ERROR);
            $items[] = ['type' => 'navigation', 'id' => (string) $row['id'], 'label' => $permittedOnly ? (string) ($labels[$locale] ?? reset($labels)) : hash('sha256', (string) $row['labels']), 'href' => null];
        }

        return $items;
    }
}
