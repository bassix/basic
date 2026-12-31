<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Delete;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\Metadata\Patch;
use ApiPlatform\Metadata\Post;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Contact\Application\ContactInbox;
use App\Core\Contact\Application\ContactStatusRefused;
use App\Core\Contact\Application\ReleaseContactRequest;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactRequestDetail;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * The inbox mutations (R-32-24): PATCH changes the status within the inbox, DELETE removes the request, POST release
 * takes a spam request out of the quarantine and plans its mails once (R-95-13). The origin and content type were
 * checked before (R-95-38); refusals leave as generic problems that echo nothing of the request or the body.
 *
 * @implements ProcessorInterface<mixed, ContactRequestDetail|null>
 */
final readonly class ContactInboxProcessor implements ProcessorInterface
{
    public const int MAX_BODY_BYTES = 1024;

    public function __construct(private ContactInbox $inbox, private ReleaseContactRequest $release, private Security $security)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): ?ContactRequestDetail
    {
        $id = (string) ($uriVariables['id'] ?? '');
        $actor = $this->security->getUser();

        if (!$actor instanceof UserInterface) {
            throw new \LogicException('A contact mutation requires an authenticated staff member.');
        }

        try {
            if ($operation instanceof Delete) {
                $this->inbox->delete($id, $actor->getUserIdentifier());

                return null;
            }

            if ($operation instanceof Patch) {
                if (str_ends_with($operation->getUriTemplate() ?? '', '/assignment')) {
                    return ContactRequestDetail::of($this->inbox->assign($id, $this->assignee($context['request'] ?? null), $actor->getUserIdentifier()));
                }

                [$status, $seenAt, $openedFrom] = $this->status($context['request'] ?? null);

                return ContactRequestDetail::of($this->inbox->changeStatus($id, $status, $actor->getUserIdentifier(), $seenAt, $openedFrom));
            }

            if ($operation instanceof Post && str_ends_with($operation->getUriTemplate() ?? '', '/trash')) {
                return ContactRequestDetail::of($this->inbox->trash($id, $actor->getUserIdentifier()));
            }

            if ($operation instanceof Post && str_ends_with($operation->getUriTemplate() ?? '', '/restore')) {
                return ContactRequestDetail::of($this->inbox->restore($id, $actor->getUserIdentifier()));
            }

            if ($operation instanceof Post && str_ends_with($operation->getUriTemplate() ?? '', '/spam')) {
                return ContactRequestDetail::of($this->inbox->markSpam($id, $actor->getUserIdentifier()));
            }

            return ContactRequestDetail::of(($this->release)($id, $actor->getUserIdentifier()));
        } catch (UnknownContactRequest) {
            throw new NotFoundHttpException();
        } catch (ContactStatusRefused $refused) {
            throw $operation instanceof Patch ? new Rejected(Rejection::Validation, violations: [['field' => 'status', 'code' => $refused->reason]]) : new ConflictHttpException();
        }
    }

    private function assignee(mixed $request): ?string
    {
        $payload = $this->payload($request);

        if (['assigneeId'] !== array_keys($payload) || (null !== $payload['assigneeId'] && !\is_string($payload['assigneeId']))) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $payload['assigneeId'];
    }

    /** @return array{string,?string,?string} */
    private function status(mixed $request): array
    {
        $payload = $this->payload($request);

        $seenAt = $payload['seenAt'] ?? null;

        if (array_key_exists('seenAt', $payload) && (!\is_string($seenAt) || 1 !== preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/D', $seenAt))) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $openedFrom = $payload['openedFrom'] ?? null;

        if (array_key_exists('openedFrom', $payload) && (!\in_array($openedFrom, ['new', 'read', 'done'], true) || ($payload['status'] ?? null) !== ('done' === $openedFrom ? 'done' : 'read'))) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        unset($payload['seenAt'], $payload['openedFrom']);

        if (['status'] !== array_keys($payload)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return \is_string($payload['status']) ? [$payload['status'], $seenAt, $openedFrom] : throw new Rejected(Rejection::Validation, violations: [['field' => 'status', 'code' => ContactStatusRefused::INVALID]]);
    }

    /** @return array<string,mixed> */
    private function payload(mixed $request): array
    {
        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }
        $body = $request->getContent();

        if (\strlen($body) > self::MAX_BODY_BYTES) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            $payload = json_decode($body, true, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        if (!\is_array($payload) || !str_starts_with(ltrim($body), '{')) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $payload;
    }
}
