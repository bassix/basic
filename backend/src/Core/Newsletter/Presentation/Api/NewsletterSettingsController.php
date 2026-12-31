<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use App\Core\Newsletter\Module\ModuleDefinition;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpKernel\Attribute\AsController;
use Symfony\Component\Routing\Attribute\Route;

#[AsController]
final readonly class NewsletterSettingsController
{
    #[Route('/api/admin/modules/{id}/settings', name: 'module_mail_read', requirements: ['id' => ModuleRegistry::NEWSLETTER], defaults: ['_action' => ModuleDefinition::SETTINGS_READ], methods: ['GET'])]
    public function __invoke(string $id, ModuleSettings $store): JsonResponse
    {
        return new JsonResponse($store->read($id), headers: ['Cache-Control' => 'no-store']);
    }
}
