<?php

declare(strict_types=1);

namespace App\Core\Site\Domain;

use App\Core\Shared\Domain\ComposedText;

/**
 * Operator aggregate (single row, data contract in plan/90-reference/92-architecture.md). It holds public, internal and
 * transport data side by side: nothing leaves through it, views are built by explicit allowlist mappers
 * (R-95-07). A person is {name, address?, email?, phone?} or {sameAs: 'owner'}. `website` is the one public URL
 * (plain text, https only).
 *
 * The model is closed (ARCH-03): every property reads publicly but is written only here. The constructor and the change
 * operations (address, people, contact, routing, identity, details) run the same {@see OperatorValidation} against the
 * matrix before they assign, so an invalid operator cannot be introduced by any writer. {@see self::replaceWith()}
 * takes over a whole operator that was built valid. An {@see OperatorDraft} (preview of the admin form) skips the duties
 * of the matrix and cannot be stored.
 *
 * @phpstan-type Person array<string, string>
 */
class Operator
{
    /** The fields in the order of the contract; the names of the properties. */
    public const array FIELDS = [
        'legalName', 'tradeName', 'legalForm', 'offering', 'owner', 'representatives', 'contactPerson', 'responsiblePerson', 'street', 'houseNumber', 'addressSuffix', 'postalCode', 'city', 'region', 'countryCode', 'publicEmail', 'publicPhone', 'mobile', 'whatsapp', 'fax', 'website', 'contactRecipients', 'systemRecipients', 'moderationRecipients', 'fromAddress', 'bounceAddress', 'publicReplyAddress', 'registerCourt', 'registerNumber', 'vatId', 'economicId', 'supervisoryAuthority', 'professionalInfo', 'dpoName', 'dpoEmail', 'responsibleAddress', 'hostingProvider', 'hostingCountry', 'developerCompany', 'developerStreet', 'developerPostalCode', 'developerCity', 'developerCountryCode', 'developerPhone', 'developerEmail', 'developerUrl',
    ];

    public private(set) int $id = 1;

    public private(set) string $legalName = '';

    public private(set) ?string $tradeName = null;

    public private(set) string $legalForm = '';

    public private(set) string $offering = '';

    /** @var Person */
    public private(set) array $owner = [];

    /** @var list<Person> */
    public private(set) array $representatives = [];

    /** @var Person */
    public private(set) array $contactPerson = [];

    /** @var Person|null */
    public private(set) ?array $responsiblePerson = null;

    public private(set) string $street = '';

    public private(set) string $houseNumber = '';

    public private(set) ?string $addressSuffix = null;

    public private(set) string $postalCode = '';

    public private(set) string $city = '';

    public private(set) ?string $region = null;

    public private(set) string $countryCode = '';

    public private(set) string $publicEmail = '';

    public private(set) string $publicPhone = '';

    public private(set) ?string $mobile = null;

    public private(set) ?string $whatsapp = null;

    public private(set) ?string $fax = null;

    public private(set) ?string $website = null;

    /** @var list<string> */
    public private(set) array $contactRecipients = [];

    /** @var list<string> */
    public private(set) array $systemRecipients = [];

    /** @var list<string> */
    public private(set) array $moderationRecipients = [];

    public private(set) string $fromAddress = '';

    public private(set) string $bounceAddress = '';

    public private(set) string $publicReplyAddress = '';

    public private(set) ?string $registerCourt = null;

    public private(set) ?string $registerNumber = null;

    public private(set) ?string $vatId = null;

    public private(set) ?string $economicId = null;

    public private(set) ?string $supervisoryAuthority = null;

    public private(set) ?string $professionalInfo = null;

    public private(set) ?string $dpoName = null;

    public private(set) ?string $dpoEmail = null;

    public private(set) ?string $responsibleAddress = null;

    public private(set) string $hostingProvider = '';

    public private(set) string $hostingCountry = '';

    public private(set) ?string $developerCompany = null;

    public private(set) ?string $developerStreet = null;

    public private(set) ?string $developerPostalCode = null;

    public private(set) ?string $developerCity = null;

    public private(set) ?string $developerCountryCode = null;

    public private(set) ?string $developerPhone = null;

    public private(set) ?string $developerEmail = null;

    public private(set) ?string $developerUrl = null;

    public function __construct(
        OperatorPolicy $policy,
        string $legalName,
        string $legalForm,
        string $offering,
        OperatorAddress $address,
        OperatorPeople $people,
        OperatorContact $contact,
        OperatorRouting $routing,
        string $hostingProvider,
        string $hostingCountry,
        ?string $tradeName = null,
        ?string $registerCourt = null,
        ?string $registerNumber = null,
        ?string $vatId = null,
        ?string $economicId = null,
        ?string $supervisoryAuthority = null,
        ?string $professionalInfo = null,
        ?string $dpoName = null,
        ?OperatorDeveloper $developer = null,
    ) {
        $this->settle(
            [
                ...$this->identity($legalName, $tradeName, $legalForm, $offering),
                ...$this->details($registerCourt, $registerNumber, $vatId, $economicId, $supervisoryAuthority, $professionalInfo, $dpoName, $hostingProvider, $hostingCountry),
                ...$address->fields(), ...$people->fields(), ...$contact->fields(), ...$routing->fields(), ...($developer ?? new OperatorDeveloper())->fields(),
            ],
            $policy,
        );
    }

    /** Whether this is a preview that lacks the duties of the matrix and cannot be stored, see {@see OperatorDraft}. */
    public function isDraft(): bool
    {
        return false;
    }

    public function changeIdentity(OperatorPolicy $policy, string $legalName, ?string $tradeName, string $legalForm, string $offering): void
    {
        $this->change($policy, $this->identity($legalName, $tradeName, $legalForm, $offering));
    }

    public function changeAddress(OperatorPolicy $policy, OperatorAddress $address): void
    {
        $this->change($policy, $address->fields());
    }

    public function changePeople(OperatorPolicy $policy, OperatorPeople $people): void
    {
        $this->change($policy, $people->fields());
    }

    public function changeContact(OperatorPolicy $policy, OperatorContact $contact): void
    {
        $this->change($policy, $contact->fields());
    }

    public function changeDeveloper(OperatorPolicy $policy, OperatorDeveloper $developer): void
    {
        $this->change($policy, $developer->fields());
    }

    public function changeRouting(OperatorPolicy $policy, OperatorRouting $routing): void
    {
        $this->change($policy, $routing->fields());
    }

    public function changeDetails(
        OperatorPolicy $policy,
        ?string $registerCourt,
        ?string $registerNumber,
        ?string $vatId,
        ?string $economicId,
        ?string $supervisoryAuthority,
        ?string $professionalInfo,
        ?string $dpoName,
        string $hostingProvider,
        string $hostingCountry,
    ): void {
        $this->change($policy, $this->details($registerCourt, $registerNumber, $vatId, $economicId, $supervisoryAuthority, $professionalInfo, $dpoName, $hostingProvider, $hostingCountry));
    }

    /** Replaces every field by those of an operator that was built valid, so a whole record can change at once (matrix duties span the areas). */
    public function replaceWith(self $valid): void
    {
        if ($this->isDraft() || $valid->isDraft()) {
            throw new \LogicException('A draft operator cannot be stored.');
        }

        foreach (self::FIELDS as $field) {
            $this->{$field} = $valid->{$field};
        }
    }

    /** @return array<string, mixed> */
    private function identity(string $legalName, ?string $tradeName, string $legalForm, string $offering): array
    {
        return ['legalName' => ComposedText::of($legalName), 'tradeName' => null === $tradeName ? null : ComposedText::of($tradeName), 'legalForm' => $legalForm, 'offering' => $offering];
    }

    /** @return array<string, mixed> */
    private function details(?string $registerCourt, ?string $registerNumber, ?string $vatId, ?string $economicId, ?string $supervisoryAuthority, ?string $professionalInfo, ?string $dpoName, string $hostingProvider, string $hostingCountry): array
    {
        return [
            'registerCourt'    => $registerCourt, 'registerNumber' => $registerNumber, 'vatId' => $vatId, 'economicId' => $economicId, 'supervisoryAuthority' => $supervisoryAuthority,
            'professionalInfo' => $professionalInfo, 'dpoName' => null === $dpoName ? null : ComposedText::of($dpoName), 'hostingProvider' => $hostingProvider, 'hostingCountry' => $hostingCountry,
        ];
    }

    /** @param array<string, mixed> $changes */
    private function change(OperatorPolicy $policy, array $changes): void
    {
        $this->settle([...array_intersect_key(get_object_vars($this), array_flip(self::FIELDS)), ...$changes], $policy);
    }

    /** @param array<string, mixed> $record */
    private function settle(array $record, OperatorPolicy $policy): void
    {
        [$settled, $violations] = OperatorValidation::settle($record, $policy, !$this->isDraft());

        if ([] !== $violations) {
            throw new OperatorInvalid($violations);
        }

        foreach (self::FIELDS as $field) {
            $this->{$field} = $settled[$field];
        }
    }
}
