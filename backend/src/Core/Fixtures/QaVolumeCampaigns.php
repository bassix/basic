<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\SetContext;
use App\Core\Shared\Application\SetData;
use Doctrine\ORM\EntityManagerInterface;

/** Internal history adopter; command writes remain disabled. SMTP acceptance never asserts inbox delivery.
 *
 * @phpstan-import-type Entry from QaVolumePlan
 */
final readonly class QaVolumeCampaigns
{
    private ContentSetSections $sections;

    public function __construct(private EntityManagerInterface $entities, private QaVolumeMail $mail, ?ContentSetSections $sections = null)
    {
        $this->sections = $sections ?? ContentSetSections::standalone($entities);
    }

    public function preflight(QaVolumePlan $plan, QaVolumeReadProgress $progress): void
    {
        $rows = $plan->inventories();
        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_HISTORY, $plan->anchor, $plan->uuid(...));

        foreach ($this->sections->checkpoints($plan, $ctx, $rows) as $identity => $parts) {
            if ('complete' !== $progress->state($identity)) {
                $this->check($plan, $rows, $parts);
            }
        }
    }

    public function load(QaVolumePlan $plan, QaVolumeProgress $progress): void
    {
        $rows = $plan->inventories();
        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_HISTORY, $plan->anchor, $plan->uuid(...));

        foreach ($this->sections->checkpoints($plan, $ctx, $rows, writing: true) as $identity => $parts) {
            $progress->database($identity, function () use ($plan, $rows, $parts): void {
                $this->check($plan, $rows, $parts);

                $intents = [];

                foreach ($rows['intent'] as $intent) {
                    if (isset($intent['links']['recipient'])) {
                        $intents[$intent['links']['recipient']][] = $intent;
                    }
                }
                $mail = function (string $recipient, string $address, string $ref, string $subject) use ($plan, $intents): void {
                    foreach ($intents[$recipient] ?? [] as $intent) {
                        if ($intent['data']['address'] !== $address || $intent['data']['recordId'] !== $ref) {
                            throw new \DomainException('QA volume refused: historical recipient mismatch.');
                        }

                        foreach ($this->mail->records($plan, $intent, $subject) as $record) {
                            $this->entities->persist($record);
                        }
                    }
                };
                $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_HISTORY, $plan->anchor, $plan->uuid(...), mail: $mail);
                $this->sections->run('load', $parts, $ctx);
            });
        }
    }

    /** @param array<string, list<Entry>> $rows
     * @param array<string, SetData> $parts
     */
    private function check(QaVolumePlan $plan, array $rows, array $parts): void
    {
        $ids = [];
        $selection = static function (string $id) use (&$ids): void {
            $ids[] = $id;
        };
        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_HISTORY, $plan->anchor, $plan->uuid(...), selection: $selection);
        $this->sections->run('validate', $parts, $ctx);
        $intents = [];

        foreach ($rows['intent'] as $row) {
            if (\in_array($row['links']['recipient'] ?? '', $ids, true)) {
                $data = $row['data'];
                $this->absent(MailIntent::class, $row['id'], ['occasion' => $data['occasion'], 'recordId' => $data['recordId'], 'role' => $data['role'], 'address' => $data['address']]);
                $intents[] = $row['id'];
            }
        }

        foreach (['event' => MailEvent::class, 'report' => MailDeliveryReport::class] as $kind => $class) {
            foreach ($rows[$kind] as $row) {
                if (\in_array($row['links']['intent'], $intents, true)) {
                    $this->absent($class, $row['id'], 'report' === $kind ? ['reportHash' => hash('sha256', $row['links']['intent'])] : ['id' => $row['id']]);
                }
            }
        }
    }

    /** @param class-string $class
     * @param array<string, string> $natural
     */
    private function absent(string $class, string $id, array $natural = []): void
    {
        $repository = $this->entities->getRepository($class);

        if (null !== $repository->find($id) || ([] !== $natural && null !== $repository->findOneBy($natural))) {
            throw new \DomainException('QA volume refused: campaign history identity collision.');
        }
    }
}
