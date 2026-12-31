<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Mail\Application\AdministerMailAccount;
use App\Core\Mail\Application\MailAccountVersionConflict;
use App\Core\Mail\Presentation\Api\Resource\MailAccountAdmin;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\UnprocessableEntityHttpException;

/**
 * @implements ProviderInterface<MailAccountAdmin>
 * @implements ProcessorInterface<mixed,MailAccountAdmin>
 */
final readonly class MailAccountAdminState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private AdministerMailAccount $accounts, private Security $security)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MailAccountAdmin
    {
        $request = $context['request'] ?? null;
        $detail = $request instanceof Request && $request->isMethod('GET') && !$request->query->has('view');

        return new MailAccountAdmin(...$this->accounts->read($detail && $this->security->isGranted('mail.accounts.write')));
    }
    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): MailAccountAdmin
    {
        try {
            return new MailAccountAdmin(...$this->accounts->replace($this->body($context), $this->security->getUser()?->getUserIdentifier() ?? 'unknown'));
        } catch (MailAccountVersionConflict) {
            throw new ConflictHttpException('The account version is stale; reload before saving.');
        } catch (\InvalidArgumentException $exception) {
            // Never echo the exception text: it may come from the credential vault or a library.
            throw new UnprocessableEntityHttpException('The mail account is invalid.', $exception);
        }
    }

    /**
     * @param array<string,mixed> $context
     *
     * @return array<string,mixed>
     */
    private function body(array $context): array
    {
        $request = $context['request'] ?? null;
        $body = $request instanceof Request ? $request->getContent() : throw new BadRequestHttpException();

        if (\strlen($body) > 16384) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            $value = json_decode($body, true, 12, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        return \is_array($value) && str_starts_with(ltrim($body), '{') ? $value : throw new BadRequestHttpException();
    }
}
