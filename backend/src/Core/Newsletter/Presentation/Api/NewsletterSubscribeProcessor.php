<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Newsletter\Application\SubscribeToNewsletter;
use App\Core\Newsletter\Presentation\Api\Resource\NewsletterReceipt;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\JsonBody;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;

/**
 * `POST /api/newsletter/subscribe` (R-30-11): reads the raw JSON object, refuses members the contract does not name,
 * and hands the Submission to the use case, which runs honeypot, token, limits and validation in that order. Whatever
 * the use case decides without refusing, the answer is the same 202.
 *
 * @implements ProcessorInterface<mixed, NewsletterReceipt>
 */
final readonly class NewsletterSubscribeProcessor implements ProcessorInterface
{
    public const int MAX_BODY_BYTES = 8192;

    private const int LISTS_MAX = 20;

    private const array MEMBERS = ['email', 'name', 'consent', 'consentText', 'locale', 'hp', 'ts0', 'ts', 'nonce', 'sig', 'lists'];

    public function __construct(private SubscribeToNewsletter $subscribe)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): NewsletterReceipt
    {
        $body = JsonBody::object($context['request'] ?? null, self::MAX_BODY_BYTES, members: self::MEMBERS, requireJson: true);
        $request = $context['request'];
        \assert($request instanceof Request);
        $lists = $body['lists'] ?? [];

        if (!\is_array($lists) || !array_is_list($lists) || \count($lists) > self::LISTS_MAX || [] !== array_filter($lists, static fn (mixed $id): bool => !\is_string($id) || \strlen($id) > 36)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        ($this->subscribe)(Submission::fromRequest($request, FormTokens::NEWSLETTER, $body), $lists, $body['name'] ?? null);

        return new NewsletterReceipt();
    }
}
