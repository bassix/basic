<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Shared\Application\MailMarkdownRenderer;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

final readonly class CampaignMediaUsages implements MediaUsageProvider
{
    public function __construct(private CampaignDocumentUses $uses, private MailMarkdownRenderer $markdown, private ModuleGate $modules, private AuthorizationCheckerInterface $authorization)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        if ($permittedOnly && (!$this->authorization->isGranted('newsletter.campaigns.read') || !$this->modules->isActive(ModuleRegistry::NEWSLETTER))) {
            return [];
        }
        $items = [];

        foreach ($this->uses->candidates($assetId) as $row) {
            foreach ($row['bodies'] as $body) {
                if (in_array(strtolower($assetId), CampaignImages::read($body, $this->markdown)['documents'], true)) {
                    $items[] = ['type' => 'campaign', 'id' => (string) $row['id'], 'label' => $permittedOnly ? (string) $row['name'] : hash('sha256', (string) $row['version']), 'href' => null];

                    break;
                }
            }
        }

        return $items;
    }
}
