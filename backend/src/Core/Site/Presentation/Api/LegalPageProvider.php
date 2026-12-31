<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Presentation\Api\Resource\LegalPage;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<LegalPage> */
final readonly class LegalPageProvider implements ProviderInterface
{
    public function __construct(private GetLegalPage $getLegalPage)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): LegalPage
    {
        $page = ($this->getLegalPage)((string) ($uriVariables['locale'] ?? ''), (string) ($uriVariables['slug'] ?? ''));

        return null === $page ? throw new NotFoundHttpException(headers: ['Cache-Control' => 'no-store']) : new LegalPage(...$page);
    }
}
