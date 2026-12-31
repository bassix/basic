<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Domain\MailSuppression;
use App\Core\Shared\Application\SetContext;
use Doctrine\ORM\EntityManagerInterface;

/**
 * Internal historical adopter only. No submission, sign-up, mail, account or dispatch flows.
 * Module rows, append-only demo evidence and relations commit together with one durable receipt.
 */
final readonly class QaVolumeActivity
{
    private ContentSetSections $sections;

    public function __construct(private EntityManagerInterface $entities, ?ContentSetSections $sections = null)
    {
        $this->sections = $sections ?? ContentSetSections::standalone($entities);
    }

    public function preflight(QaVolumePlan $plan, QaVolumeReadProgress $progress): void
    {
        foreach ($this->batches($plan) as $identity => $records) {
            if ('complete' === $progress->state($identity)) {
                continue;
            }

            foreach ($records as $record) {
                $repository = $this->entities->getRepository($record::class);

                // A reservation alone never proves ownership, including on interrupted recovery.
                if (null !== $repository->find($record->id) || null !== $repository->findOneBy(['address' => $record->address])) {
                    throw new \DomainException('QA volume refused: activity identity or natural key collision.');
                }
            }
        }

        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_ACTIVITY, $plan->anchor, $plan->uuid(...));

        foreach ($this->sections->checkpoints($plan, $ctx) as $identity => $parts) {
            if ('complete' !== $progress->state($identity)) {
                $this->sections->run('validate', $parts, $ctx);
            }
        }
    }

    public function load(QaVolumePlan $plan, QaVolumeProgress $progress): void
    {
        foreach ($this->batches($plan) as $identity => $records) {
            $progress->database($identity, function () use ($plan, $progress, $records): void {
                // Recheck unowned work in the write transaction; completed batches are never inspected or refilled.
                $this->preflight($plan, $progress);

                foreach ($records as $record) {
                    $this->entities->persist($record);
                }
            });
        }

        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_ACTIVITY, $plan->anchor, $plan->uuid(...));

        foreach ($this->sections->checkpoints($plan, $ctx) as $identity => $parts) {
            $progress->database($identity, function () use ($plan, $progress, $ctx, $parts): void {
                $this->preflight($plan, $progress);
                $this->sections->run('load', $parts, $ctx);
            });
        }
    }

    /** @return array<string, list<MailSuppression>> */
    private function batches(QaVolumePlan $plan): array
    {
        $rows = $plan->inventories();
        $suppressions = [];

        foreach ($rows['suppression'] as $row) {
            $record = new MailSuppression($row['id'], $row['data']['address'], $row['data']['reason'], $row['data']['statusCode'], $row['at']);

            if ('lifted' === $row['data']['status']) {
                $record->lift($row['at'], QaVolumePlan::OWNER);
            }
            $suppressions[] = $record;
        }

        return [QaVolumePlan::OWNER . ':activity:suppressions' => $suppressions];
    }
}
