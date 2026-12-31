<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Contact\Application\ContactInbox;
use App\Core\Contact\Application\ContactRequestView;
use App\Core\Contact\Application\ContactStatusRefused;
use App\Core\Contact\Application\ReadContactReplies;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactReplySummary;
use App\Core\Contact\Presentation\Api\Resource\ContactRequestDetail;
use App\Core\Contact\Presentation\Api\Resource\ContactRequestPage;
use App\Core\Contact\Presentation\Api\Resource\ContactRequestSummary;
use App\Core\Shared\Application\CustomerFilters;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * Reads the inbox for the admin (R-32-24): a page of the list, or one request. Neither changes a status (R-95-38).
 * The query values are checked before anything is read and never echoed.
 *
 * @implements ProviderInterface<ContactRequestPage|ContactRequestDetail>
 */
final readonly class ContactInboxProvider implements ProviderInterface
{
    public function __construct(private ContactInbox $inbox, private Security $security, private ReadContactReplies $replies, private CustomerFilters $customers)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContactRequestPage|ContactRequestDetail
    {
        if (ContactRequestPage::class !== $operation->getClass()) {
            try {
                return ContactRequestDetail::of($this->inbox->read((string) ($uriVariables['id'] ?? '')));
            } catch (UnknownContactRequest) {
                throw new NotFoundHttpException();
            }
        }
        $query = ($context['request'] ?? null) instanceof Request ? $context['request']->query->all() : [];
        $customer = $this->customers->read($query, ModuleRegistry::CONTACT);
        $status = $query['status'] ?? null;

        if ('all' === $status) {
            $status = null;
        }

        if (null !== $status && !\is_string($status)) {
            throw $this->invalid('status');
        }

        try {
            $sort = $query['sort'] ?? 'received';
            $direction = $query['direction'] ?? 'desc';
            $search = $query['search'] ?? null;

            if (!\is_string($sort) || !\in_array($sort, ['name', 'email', 'subject', 'received'], true)) {
                throw $this->invalid('sort');
            }

            if (!\is_string($direction) || !\in_array($direction, ['asc', 'desc'], true)) {
                throw $this->invalid('direction');
            }

            if (null !== $search && (!\is_string($search) || mb_strlen($search) > 200)) {
                throw $this->invalid('search');
            }
            $assignment = $query['assignment'] ?? 'team';

            if (!\is_string($assignment) || !\in_array($assignment, ['team', 'mine', 'unassigned'], true)) {
                throw $this->invalid('assignment');
            }
            $actor = $this->security->getUser();

            if (!$actor instanceof UserInterface) {
                throw new \LogicException('A contact inbox request requires an authenticated staff member.');
            }
            $from = $this->dateFilter($query, 'from');
            $to = $this->dateFilter($query, 'to');

            if ($from instanceof \DateTimeImmutable && $to instanceof \DateTimeImmutable && $from > $to) {
                throw $this->invalid('from');
            }

            return ContactRequestPage::of($this->inbox->list($status, $this->number($query, 'page', 1), $this->number($query, 'limit', ContactInbox::DEFAULT_LIMIT), $sort, $direction, $search, $from, $to, $assignment, $actor->getUserIdentifier(), $customer), $this->summary(...));
        } catch (ContactStatusRefused) {
            throw $this->invalid('status');
        }
    }

    private function summary(ContactRequestView $request): ContactRequestSummary
    {
        $last = null;

        if ($this->security->isGranted('contact.reply')) {
            $reply = $this->replies->page($request->id, 1, 1)['items'][0] ?? null;

            if (null !== $reply) {
                $last = new ContactReplySummary($reply->direction, $reply->status, $reply->createdAt);
            }
        }

        return ContactRequestSummary::of($request, $last);
    }

    /** @param array<string, mixed> $query */
    private function number(array $query, string $field, int $default): int
    {
        $value = $query[$field] ?? null;

        if (null === $value) {
            return $default;
        }

        if (!\is_string($value) || 1 !== preg_match('/^-?\d{1,6}$/', $value)) {
            throw $this->invalid($field);
        }

        return (int) $value;
    }

    private function invalid(string $field): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
    }

    /** @param array<string, mixed> $query */
    private function dateFilter(array $query, string $field): ?\DateTimeImmutable
    {
        $value = $query[$field] ?? null;

        if (null === $value) {
            return null;
        }

        if (!\is_string($value) || 1 !== preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
            throw $this->invalid($field);
        }
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $value);

        if (false === $date || $date->format('Y-m-d') !== $value) {
            throw $this->invalid($field);
        }

        return 'to' === $field ? $date->modify('+1 day') : $date;
    }

}
