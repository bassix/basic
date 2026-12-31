<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Presentation\Api\Resource\EditorPageLanguages;
use App\Core\Content\Presentation\Api\Resource\EditorPublicationCheck;
use App\Core\Content\Presentation\Api\Resource\EditorPublicationChecks;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProviderInterface<EditorPageLanguages|EditorPublicationCheck>
 * @implements ProcessorInterface<mixed,EditorPageLanguages|EditorPublicationChecks> */
final readonly class PagePublicationState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private PagePublication $publication, private TokenStorageInterface $tokens, #[Autowire(service: 'limiter.publication_check')] private RateLimiterFactory $budget)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): EditorPageLanguages|EditorPublicationCheck
    {
        $id = (string) ($uriVariables['id'] ?? '');

        if (EditorPublicationCheck::class === $operation->getClass()) {
            $this->limit();
            $request = $context['request'] ?? null;
            $query = $request instanceof Request ? $request->query->all() : [];

            if ([] !== array_diff(array_keys($query), ['locale']) || (array_key_exists('locale', $query) && !is_string($query['locale']))) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'locale', 'code' => 'invalid']]);
            }

            return new EditorPublicationCheck(...$this->publication->check($id, $query['locale'] ?? null));
        }

        return new EditorPageLanguages($this->publication->languages($id));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): EditorPageLanguages|EditorPublicationChecks
    {
        $this->limit();
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }$raw = $request->getContent();

        if (strlen($raw) > 32768) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!is_array($body) || !str_starts_with(ltrim($raw), '{')) {
            throw new BadRequestHttpException();
        }

        if (EditorPublicationChecks::class === $operation->getClass()) {
            return new EditorPublicationChecks($this->publication->checks($body));
        }

        return new EditorPageLanguages($this->publication->change((string) ($uriVariables['id'] ?? ''), (string) ($uriVariables['locale'] ?? ''), $body));
    }
    private function limit(): void
    {
        try {
            $limit = $this->budget->create(hash('sha256', 'page-publication:' . ($this->tokens->getToken()?->getUserIdentifier() ?? '')))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }
    }
}
