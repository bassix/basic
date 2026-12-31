<?php

declare(strict_types=1);

namespace App\Core\Content\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Content\Application\ContentAdministration;
use App\Core\Content\Presentation\Api\Resource\EditorContentAction;
use App\Core\Content\Presentation\Api\Resource\EditorContentBulk;
use App\Core\Content\Presentation\Api\Resource\EditorContentCheck;
use App\Core\Content\Presentation\Api\Resource\EditorContentWrite;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\RateLimiter\RateLimiterFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;

/** @implements ProviderInterface<EditorContentCheck>
 * @implements ProcessorInterface<mixed,EditorContentWrite|EditorContentAction|EditorContentBulk> */
final readonly class ContentAdministrationState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private ContentAdministration $contents, private TokenStorageInterface $tokens, #[Autowire(service: 'limiter.publication_check')] private RateLimiterFactory $budget)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): EditorContentCheck
    {
        return new EditorContentCheck(...$this->contents->check((string) ($uriVariables['id'] ?? '')));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): EditorContentWrite|EditorContentAction|EditorContentBulk
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if (EditorContentWrite::class === $operation->getClass()) {
            try {
                $limit = $this->budget->create(hash('sha256', 'content-save:' . ($this->tokens->getToken()?->getUserIdentifier() ?? '')))->consume();
            } catch (\Throwable) {
                throw new Rejected(Rejection::StoreUnavailable);
            }

            if (!$limit->isAccepted()) {
                throw new Rejected(Rejection::RateLimited, max(1, $limit->getRetryAfter()->getTimestamp() - time()));
            }
        }
        $raw = $request->getContent();

        if (strlen($raw) > (EditorContentWrite::class === $operation->getClass() ? 8_388_608 : 32000)) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
            $wire = json_decode($raw, false, 32, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!is_array($body) || !$wire instanceof \stdClass) {
            throw new BadRequestHttpException();
        }

        foreach (['blocks', 'items'] as $key) {
            if (property_exists($wire, $key) && !is_array($wire->$key)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => $key, 'propertyPath' => $key, 'code' => 'invalid']]);
            }
        }

        return match ($operation->getClass()) {
            EditorContentBulk::class  => new EditorContentBulk($this->contents->bulk($body)),
            EditorContentWrite::class => new EditorContentWrite(...$this->contents->save(isset($uriVariables['id']) ? (string) $uriVariables['id'] : null, $body, 'copy' === $request->attributes->get('_content_action'))),
            default                   => new EditorContentAction(...$this->contents->change((string) ($uriVariables['id'] ?? ''), (string) $request->attributes->get('_content_action'), $body)),
        };
    }
}
