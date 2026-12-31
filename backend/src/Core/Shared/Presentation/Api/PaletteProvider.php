<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\FoldedText;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\PaletteSource;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\TelephoneDigits;
use App\Core\Shared\Presentation\Api\Resource\PaletteResults;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

/** @implements ProviderInterface<PaletteResults> */
final readonly class PaletteProvider implements ProviderInterface
{
    /** @var array<string,array{PaletteSource,array{module:string,permission:string,titleOnly?:bool}}> */
    private array $scopes;

    /** @param iterable<PaletteSource> $sources */
    public function __construct(
        private ModuleGate $modules,
        private AuthorizationCheckerInterface $access,
        private TokenStorageInterface $tokens,
        #[Autowire('%app.content_model%')]
        string $model,
        #[Autowire(service: 'limiter.admin_search')]
        private RateLimiterFactory $budget,
        #[AutowireIterator('app.palette')]
        iterable $sources,
    ) {
        $scopes = [];

        foreach ($sources as $source) {
            foreach ($source->scopes($model) as $scope => $definition) {
                if (isset($scopes[$scope])) {
                    throw new \LogicException('Duplicate palette scope: ' . $scope);
                }
                $scopes[$scope] = [$source, $definition];
            }
        }
        $this->scopes = $scopes;
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): PaletteResults
    {
        $scope = (string) ($uriVariables['scope'] ?? '');

        if (!isset($this->scopes[$scope])) {
            throw new NotFoundHttpException();
        }
        [$source, $definition] = $this->scopes[$scope];

        return $this->search($source, $scope, $definition, $context['request'] ?? null);
    }

    /** @param array{module:string,permission:string,titleOnly?:bool} $definition */
    private function search(PaletteSource $source, string $scope, array $definition, mixed $request): PaletteResults
    {
        $account = $this->tokens->getToken()?->getUser()?->getUserIdentifier();

        if (null === $account || !$this->access->isGranted($definition['permission']) || !$this->modules->isActive($definition['module'])) {
            throw new AccessDeniedHttpException();
        }

        $q = $request instanceof Request ? ($request->query->all()['q'] ?? null) : null;

        if (!\is_string($q) || \strlen($q) > 400 || mb_strlen($q) > 100 || 0 !== preg_match('/\p{Cc}/u', $q) || '' === ($needle = FoldedText::of(trim($q)))) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'q', 'code' => 'invalid']]);
        }
        $this->consume($account);

        $items = [];
        $digits = TelephoneDigits::needle(trim($q));
        $national = TelephoneDigits::national(trim($q));

        foreach ($source->candidates($scope, $needle) as $id => $hit) {
            $telephone = $hit['telephone'] ?? null;
            unset($hit['telephone']);

            if (str_contains(FoldedText::of($hit['title']), $needle)
                || (!($definition['titleOnly'] ?? false) && (str_contains(FoldedText::of($hit['meta']), $needle)
                    || (null !== $digits && null !== $telephone && (str_contains($telephone, $digits) || \in_array($telephone, $national, true)))))) {
                $items[$id] ??= $hit;

                if (5 === \count($items)) {
                    break;
                }
            }
        }

        return new PaletteResults(array_values($items));
    }

    private function consume(string $account): void
    {
        try {
            $limit = $this->budget->create(hash('sha256', $account))->consume();
        } catch (\Throwable) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        if (!$limit->isAccepted()) {
            throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
        }
    }
}
