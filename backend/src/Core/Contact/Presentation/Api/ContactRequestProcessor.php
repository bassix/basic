<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Contact\Application\SubmitContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactReceipt;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\FormTokens;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException;

/**
 * Reads the raw JSON body (the operation does not deserialize, so the media type and the size are checked here, before
 * anything is parsed or hashed, R-31-02, R-95-62) and hands the Submission to the use case. Refusals leave as Rejected
 * or HTTP exceptions for the problem listener; everything else is the one 202 receipt.
 *
 * @implements ProcessorInterface<mixed, ContactReceipt>
 */
final readonly class ContactRequestProcessor implements ProcessorInterface
{
    public const int MAX_BODY_BYTES = 65536;

    public function __construct(private SubmitContactRequest $submit)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ContactReceipt
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if (1 !== preg_match('~^application/json\s*(?:;|$)~i', trim((string) $request->headers->get('Content-Type')))) {
            throw new UnsupportedMediaTypeHttpException();
        }
        $body = $request->getContent();

        if (\strlen($body) > self::MAX_BODY_BYTES) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            $payload = json_decode($body, true, 8, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($payload)) {
            throw new BadRequestHttpException();
        }
        ($this->submit)(Submission::fromRequest($request, FormTokens::CONTACT, $payload));

        return new ContactReceipt();
    }
}
