<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Site\Application\OperatorRules;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorAddress;
use App\Core\Site\Domain\OperatorContact;
use App\Core\Site\Domain\OperatorPeople;
use App\Core\Site\Domain\OperatorPerson;
use App\Core\Site\Domain\OperatorPolicy;
use App\Core\Site\Domain\OperatorRouting;

/**
 * Changes an operator in a test. `apply` goes through the validated operations of the model, the way every writer must:
 * the named values replace the current ones, and an operation runs only for the areas named. `plant` writes a value
 * straight into the object the model would refuse, to simulate a legacy row or a hand-edited database that the views
 * must still treat safely.
 */
final class OperatorEdit
{
    public static function policy(): OperatorPolicy
    {
        return OperatorRules::fromFile(\dirname(__DIR__, 2) . '/config/operator-rules.yaml');
    }

    public static function apply(Operator $operator, mixed ...$c): void
    {
        $policy = self::policy();
        $get = static fn (string $field): mixed => \array_key_exists($field, $c) ? $c[$field] : get_object_vars($operator)[$field];
        $has = static fn (string ...$names): bool => [] !== array_intersect_key($c, array_flip($names));
        $person = static fn (string $field): ?OperatorPerson => OperatorPerson::of($get($field));

        if ($has('legalName', 'tradeName', 'legalForm', 'offering')) {
            $operator->changeIdentity($policy, $get('legalName'), $get('tradeName'), $get('legalForm'), $get('offering'));
        }

        if ($has('street', 'houseNumber', 'addressSuffix', 'postalCode', 'city', 'region', 'countryCode')) {
            $operator->changeAddress($policy, new OperatorAddress($get('street'), $get('houseNumber'), $get('postalCode'), $get('city'), $get('countryCode'), $get('addressSuffix'), $get('region')));
        }

        if ($has('owner', 'representatives', 'contactPerson', 'responsiblePerson', 'responsibleAddress')) {
            $operator->changePeople($policy, new OperatorPeople($person('owner') ?? new OperatorPerson(''), array_values(array_map(static fn (array $representative): OperatorPerson => OperatorPerson::of($representative) ?? new OperatorPerson(''), $get('representatives'))), $person('contactPerson') ?? new OperatorPerson(''), $person('responsiblePerson'), $get('responsibleAddress')));
        }

        if ($has('publicEmail', 'publicPhone', 'mobile', 'whatsapp', 'fax', 'website')) {
            $operator->changeContact($policy, new OperatorContact($get('publicEmail'), $get('publicPhone'), $get('mobile'), $get('whatsapp'), $get('fax'), $get('website')));
        }

        if ($has('contactRecipients', 'systemRecipients', 'moderationRecipients', 'fromAddress', 'bounceAddress', 'publicReplyAddress', 'dpoEmail')) {
            $operator->changeRouting($policy, new OperatorRouting($get('contactRecipients'), $get('systemRecipients'), $get('fromAddress'), $get('bounceAddress'), $get('publicReplyAddress'), $get('moderationRecipients'), $get('dpoEmail')));
        }

        if ($has('registerCourt', 'registerNumber', 'vatId', 'economicId', 'supervisoryAuthority', 'professionalInfo', 'dpoName', 'hostingProvider', 'hostingCountry')) {
            $operator->changeDetails($policy, $get('registerCourt'), $get('registerNumber'), $get('vatId'), $get('economicId'), $get('supervisoryAuthority'), $get('professionalInfo'), $get('dpoName'), $get('hostingProvider'), $get('hostingCountry'));
        }
    }

    public static function plant(Operator $operator, string $field, mixed $value): void
    {
        new \ReflectionProperty(Operator::class, $field)->setValue($operator, $value);
    }
}
