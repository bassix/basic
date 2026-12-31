<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Shared\Domain\FixtureLoad;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Exclude;

/** Preflight sees receipts only; no write gate or mutation API is available. */
#[Exclude]
class QaVolumeReadProgress
{
    protected const string PREFIX = QaVolumePlan::OWNER . ':';

    public function __construct(protected readonly EntityManagerInterface $entities)
    {
    }

    public function plan(\DateTimeImmutable $now): QaVolumePlan
    {
        $anchors = [];
        $receipts = $this->entities->createQuery('SELECT f.id FROM ' . FixtureLoad::class . ' f WHERE f.id LIKE :prefix')->setParameter('prefix', 'qa-volume-%')->getSingleColumnResult();

        foreach ($receipts as $id) {
            if (!\is_string($id) || !str_starts_with($id, self::PREFIX)) {
                throw new \DomainException('QA volume refused: unsupported progress version.');
            }
            $key = substr($id, \strlen(self::PREFIX));

            if (str_starts_with($key, 'a:')) {
                $value = substr($key, 2);
                $anchor = \DateTimeImmutable::createFromFormat('!Ymd\THis.u\Z', $value, new \DateTimeZone('UTC'));

                if (false === $anchor || $anchor->format('Ymd\THis.u\Z') !== $value) {
                    throw new \DomainException('QA volume refused: corrupt anchor.');
                }
                $anchors[] = $anchor;
            } elseif ('complete' !== $key && 1 !== preg_match('/^[rd]:[A-Za-z0-9_-]{43}$/D', $key)) {
                throw new \DomainException('QA volume refused: corrupt progress.');
            }

            if (str_starts_with($key, 'r:') && !\in_array(self::PREFIX . 'd:' . substr($key, 2), $receipts, true) && \in_array(self::PREFIX . 'complete', $receipts, true)) {
                throw new \DomainException('QA volume refused: unfinished completed profile.');
            }
        }

        if (1 < \count($anchors) || ([] !== $receipts && 1 !== \count($anchors))) {
            throw new \DomainException('QA volume refused: ambiguous or missing anchor.');
        }

        return new QaVolumePlan($anchors[0] ?? $now->setTimezone(new \DateTimeZone('UTC')));
    }

    public function completed(): bool
    {
        return $this->has(self::PREFIX . 'complete');
    }

    /** Planned means unowned. In-progress requires identity-specific verification by the adopter before resuming. */
    public function state(string $identity): string
    {
        return $this->has($this->key('d', $identity)) ? 'complete' : ($this->has($this->key('r', $identity)) ? 'in-progress' : 'planned');
    }

    protected function has(string $key): bool
    {
        return [] !== $this->entities->createQuery('SELECT f.id FROM ' . FixtureLoad::class . ' f WHERE f.id = :id')->setParameter('id', $key)->getSingleColumnResult();
    }

    protected function key(string $state, string $identity): string
    {
        if ('' === $identity || 256 < \strlen($identity)) {
            throw new \InvalidArgumentException('QA item identity must contain 1 to 256 bytes.');
        }

        return self::PREFIX . $state . ':' . rtrim(strtr(base64_encode(hash('sha256', $identity, true)), '+/', '-_'), '=');
    }
}
