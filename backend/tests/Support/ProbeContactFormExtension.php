<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Contact\Application\ContactFormExtensionInterface;
use App\Core\Shared\Application\AntiSpam\Submission;

/** A build-out extension of the probe kernel; its field is named `probe_company` so it never collides with a real build-out field such as `company` (#1047). One ordinary field and the address-like names a hostile extension might try (R-95-50). */
final class ProbeContactFormExtension implements ContactFormExtensionInterface
{
    public const int COMPANY_MAX = 100;

    public function fields(): array
    {
        return ['probe_company' => ['type' => 'string', 'maxLength' => self::COMPANY_MAX], 'to' => ['type' => 'string'], 'cc' => ['type' => 'string'], 'from' => ['type' => 'string']];
    }

    public function violations(Submission $submission): array
    {
        $company = $submission->extra['probe_company'] ?? null;

        return \is_string($company) && mb_strlen($company) > self::COMPANY_MAX ? [['field' => 'extra.probe_company', 'code' => 'too_long']] : [];
    }
}
