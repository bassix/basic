<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Mail\Domain\MailEvent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\Subscriber;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/** Shared counted-recipient volume, including internal, erased and orphan canaries. */
trait CampaignRecipientFixtures
{
    private function recipientCampaign(EntityManagerInterface $em, \DateTimeImmutable $at, int $count): Campaign
    {
        $campaign = new Campaign(Uuid::v7()->toRfc4122(), 'Inspection', [], 'editor', $at);
        $campaign->schedule($at, 300, 'editor', $at);
        $campaign->start($at);
        $campaign->advance('', 7, $at);
        $em->persist($campaign);

        foreach (range(0, $count - 1) as $n) {
            $id = sprintf('01900000-0000-7000-%04d-%012d', $count, $n);
            $ref = CampaignRecipient::refOf($campaign->id, $id);
            $address = (24 === $count ? 'small' : 'user') . $n . '@example.org';

            if (233 === $n) {
                $address = 'literal!_%@example.org';
            }

            if ($n < 236) {
                $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $address, 'en', 'v1', $at);

                if (234 !== $n) {
                    $em->persist($subscriber);
                }
                $em->persist(new CampaignRecipient($id, $campaign->id, $subscriber->id, $ref, $at));
            }
            $intent = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 235 === $n ? 'other' : 'newsletter', $ref, 'visitor', 1 === $n ? 'anonymized:erased-canary' : ($n >= 236 ? 'orphan-canary@example.org' : $address), ['private' => 'payload-canary'], $n >= 236 ? $at->modify('-1 day') : $at, null, null);
            $intent->claim('fixture', $at, 1);

            if ($n < 210) {
                foreach (range(1, 3) as $attempt) {
                    $intent->reject('smtp_unavailable');

                    if ($attempt < 3) {
                        $intent->claim('fixture', $at, 1);
                    }
                }
            } else {
                $intent->accept($at);
            }
            $em->persist($intent);

            if (2 === $n && 240 === $count) {
                $em->persist(MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'newsletter', $ref, 'visitor', $address, [], $at->modify('-2 days'), null, null));
            }

            if ($n < 210 && $n % 3 < 2) {
                $em->persist(new MailEvent(Uuid::v7()->toRfc4122(), $intent->id, 'delivery', 0 === $n % 3 ? 'bounced' : 'delayed', $at));
            }
        }

        return $campaign;
    }

}
