<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Mail\Application\AggregateOutboxRows;
use App\Core\Mail\Application\BulkMailPolicy;
use App\Core\Mail\Application\BusinessMailKinds;
use App\Core\Mail\Application\MailContentRenderer;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailOutbox;
use App\Core\Mail\Application\MailOutboxPrivacy;
use App\Core\Mail\Application\MailResendReference;
use App\Core\Mail\Application\MailResendSource;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Presentation\Api\Resource\MailOutboxDetail;
use App\Core\Mail\Presentation\Api\Resource\MailOutboxPage;
use App\Core\Mail\Presentation\Api\Resource\MailOutboxPreview;
use App\Core\Mail\Presentation\Api\Resource\MailOutboxRecipients;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/** @implements ProviderInterface<MailOutboxPage|MailOutboxDetail|MailOutboxPreview|MailOutboxRecipients> */
final readonly class MailOutboxProvider implements ProviderInterface
{
    public function __construct(private MailOutbox $outbox, private MailIntents $intents, private MailSnapshotStore $snapshots, private Security $security, private ?MailResendSource $resendSource = null, private ?MailContentRenderer $renderer = null, private ?MailOutboxPrivacy $privacy = null, private ?AggregateOutboxRows $campaigns = null, private ?BulkMailPolicy $bulk = null)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MailOutboxPage|MailOutboxDetail|MailOutboxPreview|MailOutboxRecipients
    {
        $id = (string) ($uriVariables['id'] ?? '');

        if (MailOutboxPreview::class === $operation->getClass()) {
            $intent = $this->intents->get($id);

            if (null === $intent?->snapshotSha256() || !BusinessMailKinds::retainsContent($intent->occasion) || str_starts_with($intent->address, 'anonymized:')) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'content', 'code' => 'snapshot_unavailable']]);
            }

            try {
                return new MailOutboxPreview($id, ...array_map(self::masked(...), $this->privacy?->redact($this->snapshots->preview($intent)) ?? $this->snapshots->preview($intent)));
            } catch (\RuntimeException) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => 'content', 'code' => 'snapshot_unavailable']]);
            }
        }

        if (MailOutboxRecipients::class === $operation->getClass()) {
            if (!$this->security->isGranted('mail.outbox.read')) {
                throw new AccessDeniedException();
            }
            $query = ($context['request'] ?? null) instanceof Request ? $context['request']->query->all() : [];
            $intent = $this->intents->get($id);

            if ($this->campaigns instanceof AggregateOutboxRows && method_exists($this->campaigns, 'inspectRecipients') && !isset($intent)) {
                try {
                    $result = $this->campaigns->inspectRecipients($id, $query, $this->bulk?->historyAccess() ?? throw new NotFoundHttpException(), true) ?? throw new NotFoundHttpException();
                } catch (\InvalidArgumentException) {
                    throw $this->invalid('query');
                }
                $result['items'] = array_map(static fn (array $row): array => $row + ['name' => null] + ('internal' === $row['identity'] ? ['recipientRole' => 'internal'] : []), $result['items']);

                return new MailOutboxRecipients(...$result);
            }
            $page = $this->number($query, 'page', 1, 100000);
            $limit = $this->number($query, 'limit', 25, 100);

            return new MailOutboxRecipients(...($this->outbox->recipients($id, $page, $limit) ?? throw new NotFoundHttpException()));
        }

        $scope = $this->scope();
        $managed = 'admin' === $scope;

        if (MailOutboxDetail::class === $operation->getClass()) {
            $detail = $this->outbox->detail($id, $scope) ?? throw new NotFoundHttpException();

            if ($managed && $this->resendSource instanceof MailResendSource) {
                $intent = $this->intents->get($id);

                if (isset($intent) && BusinessMailKinds::retainsContent($intent->occasion) && !str_starts_with($intent->address, 'anonymized:')) {
                    $reference = MailResendReference::fromIntent($intent);

                    try {
                        $version = $this->resendSource->sourceVersion($reference);
                        $source = null !== $version ? $this->resendSource->requestFor($reference, $version) : null;

                        if ($source instanceof \App\Core\Shared\Application\NotificationRequest && $this->renderer instanceof MailContentRenderer) {
                            $detail['sourceVersion'] = $version;
                            $detail['resendSource'] = ['subject' => self::masked($this->renderer->render($source)['subject']), 'version' => $version] + ($this->privacy?->recipient($source->address) ?? ['recipient' => $source->address]);
                        }
                    } catch (\RuntimeException|\DomainException|\InvalidArgumentException|\Twig\Error\Error) {
                        // A changing or unavailable source never prevents reading the delivery state.
                    }
                }
            }

            return new MailOutboxDetail(...($this->privacy?->redact($detail) ?? $detail));
        }

        $query = ($context['request'] ?? null) instanceof Request ? $context['request']->query->all() : [];
        $filter = [
            'page'    => $this->number($query, 'page', 1, 100000),
            'limit'   => $this->number($query, 'limit', 25, 100),
            'kind'    => $this->choice($query, 'kind', BusinessMailKinds::filters()),
            'view'    => $this->choice($query, 'view', ['all', 'problems', 'waiting', 'sent', 'copy']) ?? 'all',
            'sending' => $this->choice($query, 'sending', ['queued', 'sending', 'accepted', 'unknown', 'failed', 'cancelled']),
            'filing'  => $this->choice($query, 'filing', ['pending', 'storing', 'stored', 'skipped', 'failed', 'unknown']),
            'from'    => $this->date($query, 'from'),
            'to'      => $this->date($query, 'to')?->modify('+1 day'),
            'q'       => $this->search($query),
        ];

        if ('failed' === $filter['sending']) {
            $filter['view'] = 'problems';
            $filter['sending'] = null;
        }

        if ($filter['from'] instanceof \DateTimeImmutable && $filter['to'] instanceof \DateTimeImmutable && $filter['from'] >= $filter['to']) {
            throw $this->invalid('from');
        }

        $kinds = BusinessMailKinds::filters();

        return new MailOutboxPage(
            ...$this->outbox->list($filter, $scope),
            kinds: $kinds,
            kindGroups: BusinessMailKinds::groups($managed ? $kinds : BusinessMailKinds::forScope($scope)),
        );
    }

    /** The personal unsubscribe token of a bulk message grants a state change to anyone who sees it: the admin view shows `redacted`. */
    public static function masked(string $text): string
    {
        return (string) preg_replace('#(/unsubscribe/)[A-Za-z0-9._~%-]+#', '$1redacted', $text);
    }

    private function scope(): string
    {
        if ($this->security->isGranted('mail.outbox.manage')) {
            return 'admin';
        }
        $scopes = [];

        foreach (BusinessMailKinds::statusMail() as $permission => $kinds) {
            if ([] !== $kinds && $this->security->isGranted($permission)) {
                $scopes[] = $permission;
            }
        }

        if ([] === $scopes) {
            throw new AccessDeniedException();
        }

        return implode(',', $scopes);
    }

    /** @param array<string,mixed> $query */
    private function number(array $query, string $field, int $default, int $max): int
    {
        $raw = $query[$field] ?? null;

        if (null === $raw) {
            return $default;
        }

        if (!\is_string($raw) || 1 !== preg_match('/^[1-9][0-9]{0,5}$/', $raw) || (int) $raw > $max) {
            throw $this->invalid($field);
        }

        return (int) $raw;
    }

    /** @param array<string,mixed> $query
     * @param list<string> $allowed
     */
    private function choice(array $query, string $field, array $allowed): ?string
    {
        $value = $query[$field] ?? null;

        if (null === $value || '' === $value) {
            return null;
        }

        if (!\is_string($value) || !\in_array($value, $allowed, true)) {
            throw $this->invalid($field);
        }

        return $value;
    }

    /** @param array<string,mixed> $query */
    private function date(array $query, string $field): ?\DateTimeImmutable
    {
        $value = $query[$field] ?? null;

        if (null === $value || '' === $value) {
            return null;
        }

        if (!\is_string($value) || 1 !== preg_match('/^\d{4}-\d{2}-\d{2}$/', $value)) {
            throw $this->invalid($field);
        }
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $value, new \DateTimeZone('UTC'));

        if (false === $date || $date->format('Y-m-d') !== $value) {
            throw $this->invalid($field);
        }

        return $date;
    }

    /** @param array<string,mixed> $query */
    private function search(array $query): ?string
    {
        $value = $query['q'] ?? null;

        if (null === $value || '' === $value) {
            return null;
        }

        if (!\is_string($value) || mb_strlen($value) > 120 || 1 === preg_match('/[\x00-\x1f]/', $value)) {
            throw $this->invalid('q');
        }

        return $value;
    }

    private function invalid(string $field): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
    }
}
