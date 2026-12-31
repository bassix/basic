<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\PageStructure;
use App\Core\Site\Application\ReadNavigation;
use App\Core\Site\Application\WriteNavigation;
use App\Core\Site\Presentation\Api\Resource\NavigationAdmin;
use App\Core\Site\Presentation\Api\Resource\NavigationPublic;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** @implements ProviderInterface<NavigationPublic|NavigationAdmin|JsonResponse>
 * @implements ProcessorInterface<mixed, NavigationAdmin|null> */
final readonly class NavigationState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private ReadNavigation $read, private WriteNavigation $write, private PageStructure $v4)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): NavigationPublic|NavigationAdmin|JsonResponse
    {
        if (NavigationPublic::class === $operation->getClass() && $this->v4->enabled()) {
            $request = $context['request'] ?? null;
            $started = hrtime(true);
            $mainRead = $this->v4->navigation('nav:main');
            $mainTime = (hrtime(true) - $started) / 1_000_000;
            $footerStarted = hrtime(true);
            $footerRead = $this->v4->navigation('nav:footer');
            $footerTime = (hrtime(true) - $footerStarted) / 1_000_000;
            $categories = $this->read->publicCategories([...$mainRead['rows'], ...$footerRead['rows']]);
            $projection = hrtime(true);
            $main = $this->read->publicView(snapshot: $mainRead, categories: $categories);
            $mainTime += (hrtime(true) - $projection) / 1_000_000;
            $projection = hrtime(true);
            $footer = $this->read->publicView('nav:footer', $footerRead, $categories);
            $footerTime += (hrtime(true) - $projection) / 1_000_000;
            $response = new JsonResponse(new NavigationPublic(...$main, footer: $footer['items']));
            $response->setPublic()->setMaxAge(60);
            $response->headers->addCacheControlDirective('no-cache');
            $response->setVary('Accept');
            $body = $response->getContent();
            $response->setEtag(hash('sha256', false === $body ? '' : $body));

            if ($request instanceof Request) {
                $request->attributes->set('_content_navigation_started', $started);
                $request->attributes->set('_content_navigation_roots', [$mainTime, $footerTime]);
                $response->isNotModified($request);
            }

            return $response;
        }

        return NavigationPublic::class === $operation->getClass() ? new NavigationPublic(...$this->read->publicView(), footer: $this->read->publicView('nav:footer')['items']) : new NavigationAdmin(...$this->read->admin($this->root($context)));
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?NavigationAdmin
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $id = isset($uriVariables['id']) ? (string) $uriVariables['id'] : null;

        if ($operation instanceof Delete) {
            $revision = $request->query->getString('revision');

            if (1 !== preg_match('/^(?:0|[1-9][0-9]{0,9})$/D', $revision)) {
                throw new BadRequestHttpException();
            }
            $this->write->delete($id ?? '', ['revision' => (int) $revision, 'confirmPaths' => 'true' === $request->query->get('confirmPaths'), 'confirmMembershipRemoval' => 'true' === $request->query->get('confirmMembershipRemoval'), 'confirm' => 'true' === $request->query->get('confirm')], $this->root($context));

            return null;
        }
        $raw = $request->getContent();

        if (\strlen($raw) > 32768) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 6, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        if ($operation instanceof HttpOperation && str_ends_with($operation->getUriTemplate() ?? '', '/move')) {
            $this->write->move($id ?? '', $body, $this->root($context));
        } else {
            $this->write->save($id, $body, $this->root($context));
        }

        return new NavigationAdmin(...$this->read->admin($this->root($context)));
    }

    /** @param array<string, mixed> $context */
    private function root(array $context): string
    {
        $request = $context['request'] ?? null;

        return $request instanceof Request && $request->query->has('root') ? $request->query->getString('root') : 'nav:main';
    }
}
