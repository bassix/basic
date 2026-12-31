<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Site\Application\BlogAddress;
use App\Core\Site\Application\GetSite;
use App\Core\Site\Presentation\Api\Resource\Site;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<Site> */
final readonly class SiteProvider implements ProviderInterface
{
    public function __construct(
        private GetSite $getSite,
        private ModuleGate $modules,
        private BlogAddress $blog,
        #[Autowire('%app.content_model%')]
        private string $contentModel = 'v3',
        #[Autowire('%app.contact.require_acknowledgement%')]
        private bool $requireAcknowledgement = false,
        #[Autowire('%app.starter_presentation%')]
        private bool $presentation = false,
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): Site
    {
        $site = ($this->getSite)();

        if (null === $site) {
            throw new NotFoundHttpException(headers: ['Cache-Control' => 'no-store']);
        }

        $site[ModuleRegistry::BLOG]['paths'] = $this->blog->paths();
        $active = $this->modules->activeIds();
        $site['insights'] = [
            'enabled' => \in_array(ModuleRegistry::STATISTICS, $active, true),
            ...$site['insights'],
        ];

        if ($this->presentation && $site['home']['starter']) {
            $site['home']['modules'] = $this->modules->presentation($active);
        }

        return new Site(...[
            ...$site,
            'modules'      => array_values(array_intersect(ModuleRegistry::publicIds(), $active)),
            'contentModel' => $this->contentModel,
            'contact'      => ['requireAcknowledgement' => $this->requireAcknowledgement],
        ]);
    }
}
