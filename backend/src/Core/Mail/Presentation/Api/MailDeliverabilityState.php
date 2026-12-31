<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Api;

use ApiPlatform\Metadata\HttpOperation;
use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use ApiPlatform\State\ProviderInterface;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\MailDiagnostics;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Presentation\Api\Resource\MailDeliverability;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

/**
 * @implements ProviderInterface<MailDeliverability>
 * @implements ProcessorInterface<mixed,null>
 */
final readonly class MailDeliverabilityState implements ProviderInterface, ProcessorInterface
{
    public function __construct(private MailDiagnostics $diagnostics, private MailSuppressions $suppressions, private BulkMailHolds $holds, private Clock $clock, private Security $security, private LoggerInterface $securityLogger)
    {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): MailDeliverability
    {
        if ($operation instanceof HttpOperation && str_ends_with((string) $operation->getUriTemplate(), '/suppressions')) {
            if (!$this->security->isGranted('mail.accounts.read')) {
                throw new AccessDeniedException();
            }
            $query = ($context['request'] ?? null) instanceof Request ? $context['request']->query->all() : [];

            $page = $this->number($query, 'page', 1, 100000);
            $size = $this->number($query, 'size', 25, 100);

            if (!\in_array($size, [20, 25, 50, 100], true)) {
                throw $this->invalid('size');
            }
            // Both operands are bounded before multiplication (at most 9,999,900).
            $offset = ($page - 1) * $size;
            $total = $this->suppressions->countActive();

            return new MailDeliverability(items: $offset >= $total ? [] : $this->suppressions->active($size, $offset), newsletterHeld: $this->holds->isHeld(), total: $total, page: $page, pages: (int) ceil($total / $size), size: $size);
        }
        $result = $this->diagnostics->check();

        return new MailDeliverability($result['domain'], $result['selector'], $result['checks'], $result['warnings'], $result['note']);
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): null
    {
        if (str_ends_with((string) ($operation instanceof HttpOperation ? $operation->getUriTemplate() : ''), '/newsletter-hold')) {
            if (!$this->holds->resume($this->clock->now())) {
                throw new NotFoundHttpException();
            }
            $this->securityLogger->info('Newsletter safety stop resumed.', ['event' => 'newsletter_hold_resume', 'actor' => $this->security->getUser()?->getUserIdentifier() ?? 'unknown']);

            return null;
        }
        $lifted = $this->suppressions->lift((string) ($uriVariables['id'] ?? ''), $this->security->getUser()?->getUserIdentifier() ?? 'unknown', $this->clock->now());

        return $lifted ? null : throw new NotFoundHttpException();
    }

    /** @param array<string,mixed> $query */
    private function number(array $query, string $field, int $default, int $max): int
    {
        if (!\array_key_exists($field, $query)) {
            return $default;
        }
        $raw = $query[$field];

        if (!\is_string($raw) || \strlen($raw) > 6 || 1 !== preg_match('/^[1-9][0-9]{0,5}$/D', $raw) || (int) $raw > $max) {
            throw $this->invalid($field);
        }

        return (int) $raw;
    }

    private function invalid(string $field): Rejected
    {
        return new Rejected(Rejection::Validation, violations: [['field' => $field, 'code' => 'invalid']]);
    }
}
