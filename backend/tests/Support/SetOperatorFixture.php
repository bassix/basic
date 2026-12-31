<?php

declare(strict_types=1);

namespace App\Tests\Support;

/** Complete synthetic operator with optional fields deliberately omitted. */
final class SetOperatorFixture
{
    /** @return array<string, mixed> */
    public static function record(): array
    {
        return [
            'legalName'          => 'Mini Studio GmbH',
            'legalForm'          => 'gmbh',
            'offering'           => 'company',
            'owner'              => ['name' => 'Mini Owner'],
            'contactPerson'      => ['sameAs' => 'owner'],
            'street'             => 'Mini Street',
            'houseNumber'        => '12',
            'postalCode'         => '10115',
            'city'               => 'Berlin',
            'countryCode'        => 'DE',
            'publicEmail'        => 'hallo@mini.example',
            'publicPhone'        => '+49 30 5550142',
            'contactRecipients'  => ['contact@mini.example'],
            'systemRecipients'   => ['system@mini.example'],
            'fromAddress'        => 'sender@mini.example',
            'bounceAddress'      => 'bounce@mini.example',
            'publicReplyAddress' => 'reply@mini.example',
            'hostingProvider'    => 'Mini Hosting',
            'hostingCountry'     => 'DE',
            'registerCourt'      => 'Amtsgericht Berlin',
            'registerNumber'     => 'DEMO-MINI',
        ];
    }
}
