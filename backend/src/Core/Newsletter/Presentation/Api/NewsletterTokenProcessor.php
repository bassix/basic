<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Newsletter\Application\ConfirmSubscription;
use App\Core\Newsletter\Application\UnsubscribeSubscriber;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;

/**
 * `POST /api/newsletter/confirm` and `POST /api/newsletter/unsubscribe` (R-30-13, R-30-15): the token is the only
 * member. Both are POST only: the pages of the same links change nothing on GET, so scanners and prefetchers are harmless.
 *
 * @implements ProcessorInterface<mixed, null>
 */
final readonly class NewsletterTokenProcessor implements ProcessorInterface
{
    public const string CONFIRM = 'api_newsletter_confirm';

    public const string UNSUBSCRIBE = 'api_newsletter_unsubscribe';

    private const int MAX_BODY_BYTES = 1024;

    public function __construct(private ConfirmSubscription $confirm, private UnsubscribeSubscriber $unsubscribe)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        $body = JsonBody::object($context['request'] ?? null, self::MAX_BODY_BYTES, requireJson: true);

        if (['token'] !== array_keys($body)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $request = $context['request'];
        \assert($request instanceof Request);

        if (self::CONFIRM === $operation->getName()) {
            ($this->confirm)($request->getClientIp() ?? '', $body['token']);
        } else {
            ($this->unsubscribe)($body['token']);
        }

        return null;
    }
}
