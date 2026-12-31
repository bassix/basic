<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineSubscribers;
use App\Core\Shared\Application\SetContext;
use Doctrine\ORM\EntityManagerInterface;

/** @phpstan-type Record Subscriber|ConsentRecord|NewsletterList|ListMembership|Segment */
final readonly class QaHistory
{
    public function __construct(private EntityManagerInterface $entities)
    {
    }

    public function validate(SetQaActivity|SetQaCampaign $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaCampaign) {
            $campaign = $section->campaign;
            $this->absent(Campaign::class, $campaign['id']);

            foreach ($section->recipients as $row) {
                ($ctx->selection ?? throw new \LogicException('Missing selection collector.'))($row['id']);
                $this->absent(CampaignRecipient::class, $row['id'], ['ref' => $row['data']['ref']]);
                $this->absent(CampaignRecipient::class, $row['id'], ['campaignId' => $campaign['id'], 'subscriberId' => $row['links']['subscriber']]);
            }

            return;
        }

        foreach ($this->activity($section) as $record) {
            $repository = $this->entities->getRepository($record::class);
            $conflict = match (true) {
                $record instanceof Subscriber     => new DoctrineSubscribers($this->entities)->byEmail($record->email),
                $record instanceof NewsletterList => $repository->findOneBy(['key' => $record->key()]),
                $record instanceof ListMembership => $repository->findOneBy(['listId' => $record->listId, 'subscriberId' => $record->subscriberId]),
                default                           => null,
            };

            if (null !== $repository->find($record->id) || null !== $conflict) {
                throw new \DomainException('QA volume refused: activity identity or natural key collision.');
            }
        }
    }

    public function load(SetQaActivity|SetQaCampaign $section, SetContext $ctx): void
    {
        if ($section instanceof SetQaActivity) {
            foreach ($this->activity($section) as $record) {
                $this->entities->persist($record);
            }

            return;
        }
        $row = $section->campaign;
        $mail = $ctx->mail ?? throw new \LogicException('Missing history writer.');
        $content = [];

        foreach ($section->copy as $locale => $copy) {
            $content[$locale] = ['subject' => $copy['title'], 'preheader' => $copy['caption'], 'body' => $copy['body']];
        }
        $campaign = new Campaign($row['id'], $content['en']['subject'], $content, $ctx->name, $row['at']);
        $campaign->edit($campaign->name(), $content, $row['at'], ['lists' => [$row['links']['list']], 'segment' => null]);
        $campaign->schedule($row['at'], 240, $ctx->name, $row['at']);
        $campaign->start($row['at']);

        foreach ($section->recipients as $selection) {
            $subscriber = $this->entities->find(Subscriber::class, $selection['links']['subscriber']);
            $demo = $this->entities->getRepository(ConsentRecord::class)->findOneBy(['subscriberId' => $selection['links']['subscriber'], 'source' => ConsentRecord::SOURCE_DEMO]);

            if (!$subscriber instanceof Subscriber || SubscriberStatus::Confirmed !== $subscriber->status() || null === $demo) {
                throw new \DomainException('QA volume refused: confirmed demo history subscriber missing.');
            }
            $recipient = new CampaignRecipient($selection['id'], $campaign->id, $subscriber->id, CampaignRecipient::refOf($campaign->id, $selection['id']), $selection['at']);
            $this->entities->persist($recipient);

            $mail($recipient->id, $subscriber->email, $recipient->ref, $content[$subscriber->locale()]['subject']);
        }
        $campaign->finish($row['at']->modify('+60 seconds'));
        $this->entities->persist($campaign);
    }

    /** @return list<Record> */
    private function activity(SetQaActivity $section): array
    {
        $rows = $section->rows;
        $newsletter = [];

        foreach ($rows['list'] as $index => $row) {
            $newsletter[] = new NewsletterList($row['id'], $row['data']['listKey'], ($section->labels)('list', $index + 1), false, $row['at']);
        }

        foreach ($rows['subscriber'] as $row) {
            $record = new Subscriber($row['id'], $row['data']['address'], $row['data']['locale'], $row['data']['textVersion'], $row['at']);

            if ('pending' !== $row['data']['status']) {
                $record->adoptConsent($row['at']);
            }
            match ($row['data']['status']) {
                'unsubscribed' => $record->unsubscribe($row['at']),
                'bounced'      => $record->bounce(),
                'blocked'      => $record->block(),
                default        => null,
            };
            $newsletter[] = $record;
        }

        foreach ($rows['consent'] as $index => $row) {
            $newsletter[] = new ConsentRecord($row['id'], $row['links']['subscriber'], $row['data']['purpose'], $row['data']['event'], $row['data']['textVersion'], $row['data']['locale'], ConsentRecord::SOURCE_DEMO, $row['at'], ($section->metadata)('subscriber', $index + 1)[$row['data']['locale']]['body']);
        }

        foreach ($rows['membership'] as $row) {
            $newsletter[] = new ListMembership($row['id'], $row['links']['list'], $row['links']['subscriber'], $row['at']);
        }

        foreach ($rows['segment'] as $index => $row) {
            $newsletter[] = new Segment($row['id'], implode('/', ($section->labels)('segment', $index + 1)), ['list' => $row['links']['list'], 'source' => $row['data']['source']], $row['at']);
        }

        return $newsletter;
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
