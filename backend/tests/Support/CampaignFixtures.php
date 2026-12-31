<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Shared\Application\Clock;
use Symfony\Component\Uid\Uuid;

/** Subscribers in a given state for the campaign tests, written through the repository like the sign-up does. */
trait CampaignFixtures
{
    private static function subscriber(string $email, string $locale = 'en', string $status = 'confirmed', ?string $name = null): string
    {
        $container = self::getContainer();
        $now = $container->get(Clock::class)->now();
        $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $email, $locale, 'text-v1', $now);
        $subscriber->changeName($name);

        if ('confirmed' === $status || 'unsubscribed' === $status) {
            $subscriber->adoptConsent($now->modify('-1 day'));
        }

        if ('unsubscribed' === $status) {
            $subscriber->unsubscribe($now);
        }
        $container->get(Subscribers::class)->save($subscriber);

        return $subscriber->id;
    }

    /** @return array<string, mixed> a campaign body in English and German */
    private static function campaignBody(string $name = 'Autumn news', bool $unsubscribeInBody = true): array
    {
        $unsubscribe = static fn (string $label): string => $unsubscribeInBody ? "\n\n[{$label}]({{unsubscribeUrl}})" : '';

        return ['name' => $name, 'content' => [
            'en' => ['subject' => 'Autumn news', 'preheader' => 'Three things', 'body' => "Hello,\n\nThe **autumn** edition. [Our site](https://example.com/news)" . $unsubscribe('Unsubscribe')],
            'de' => ['subject' => 'Herbstnachrichten', 'preheader' => 'Drei Dinge', 'body' => "Guten Tag,\n\nDie **Herbst**-Ausgabe." . $unsubscribe('Abmelden')],
        ]];
    }
}
