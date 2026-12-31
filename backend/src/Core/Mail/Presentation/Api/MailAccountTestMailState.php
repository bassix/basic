<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Mail\Application\MailAccountVersionConflict;
use App\Core\Mail\Application\QueueMailAccountTest;
use App\Core\Mail\Presentation\Api\Resource\MailAccountTestMail;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/** @implements ProcessorInterface<mixed,MailAccountTestMail>
 * @implements ProviderInterface<MailAccountTestMail>
 */
final readonly class MailAccountTestMailState implements ProcessorInterface, ProviderInterface
{
    public function __construct(private QueueMailAccountTest $testMail)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): MailAccountTestMail
    {
        $request = $context['request'] ?? null;

        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        try {
            $body = json_decode($request->getContent(), true, 8, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($body) || !\is_int($body['version'] ?? null) || !\is_string($body['id'] ?? null) || !\is_string($body['recipient'] ?? null) || [] !== array_diff(array_keys($body), ['version', 'id', 'recipient'])) {
            throw new BadRequestHttpException();
        }

        try {
            return new MailAccountTestMail(...$this->testMail->queue($body['version'], $body['id'], $body['recipient']));
        } catch (MailAccountVersionConflict) {
            throw new ConflictHttpException('The account version is stale; reload before sending a test.');
        } catch (\DomainException) {
            throw new ConflictHttpException('The account must be verified and active before sending a test.');
        } catch (\InvalidArgumentException $exception) {
            throw new UnprocessableEntityHttpException('Invalid test-mail request.', $exception);
        }
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MailAccountTestMail
    {
        $id = $uriVariables['id'] ?? '';

        try {
            return new MailAccountTestMail('', \is_string($id) ? $this->testMail->status($id) : null, \is_string($id) ? $id : '');
        } catch (\InvalidArgumentException) {
            throw new BadRequestHttpException();
        }
    }
}
