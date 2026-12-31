<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Domain\HttpsUrl;
use App\Core\Shared\Domain\MaskedContact;
use App\Core\Site\Domain\Operator;

/**
 * The explicit mapper behind `OperatorPublic` (R-95-05a, R-95-07): every released field is listed here by hand, a new
 * `Operator` field stays private until it is added. Contacts leave only as `MaskedContact` (chunks reversed and
 * Base64-encoded, set kinds only), the website as plain text (https URL), person roles are names only, conditional
 * details and the responsible person only when `ReleasedConditionalFields` releases them. Developer contacts
 * are masked too; the optional credit is public only when its company is filled.
 */
final readonly class GetPublicOperator
{
    public function __construct(private SiteRepository $site, private ReleasedConditionalFields $released)
    {
    }

    /**
     * @param Operator|null $draft an unsaved operator to project instead of the stored one (the admin preview)
     *
     * @return array{legalName: string, tradeName: ?string, legalForm: string, owner: ?string, representatives: list<string>, contactPerson: ?string, responsiblePerson: ?string, address: array<string, ?string>, contacts: array<string, array{kind: string, parts: list<string>}>, website: ?string, details: array<string, ?string>, developer: ?array<string, string|array{kind: string, parts: list<string>}|null>}|null
     */
    public function __invoke(?Operator $draft = null): ?array
    {
        $operator = $draft ?? $this->site->operator();
        $released = $operator instanceof Operator ? $this->released->for($operator) : [];

        return $operator instanceof Operator ? [
            'legalName'         => $operator->legalName,
            'tradeName'         => $operator->tradeName,
            'legalForm'         => $operator->legalForm,
            'owner'             => $this->name($operator->owner, $operator),
            'representatives'   => $this->names($operator->representatives, $operator),
            'contactPerson'     => $this->name($operator->contactPerson, $operator),
            'responsiblePerson' => null !== $operator->responsiblePerson && \in_array('responsiblePerson', $released, true) ? $this->name($operator->responsiblePerson, $operator) : null,
            'address'           => [
                'street'        => $operator->street,
                'houseNumber'   => $operator->houseNumber,
                'addressSuffix' => $operator->addressSuffix,
                'postalCode'    => $operator->postalCode,
                'city'          => $operator->city,
                'region'        => $operator->region,
                'countryCode'   => $operator->countryCode,
            ],
            'contacts' => $this->contacts($operator),
            'website'  => null !== $operator->website && HttpsUrl::isValid($operator->website) ? $operator->website : null,
            'details'  => [
                'registerCourt'        => $this->detail('registerCourt', $operator->registerCourt, $released),
                'registerNumber'       => $this->detail('registerNumber', $operator->registerNumber, $released),
                'vatId'                => $this->detail('vatId', $operator->vatId, $released),
                'economicId'           => $this->detail('economicId', $operator->economicId, $released),
                'supervisoryAuthority' => $this->detail('supervisoryAuthority', $operator->supervisoryAuthority, $released),
                'professionalInfo'     => $this->detail('professionalInfo', $operator->professionalInfo, $released),
                'dpoName'              => $this->detail('dpoName', $operator->dpoName, $released),
                'responsibleAddress'   => $this->detail('responsibleAddress', $operator->responsibleAddress, $released),
                'hostingProvider'      => $this->detail('hostingProvider', $operator->hostingProvider, $released),
                'hostingCountry'       => $this->detail('hostingCountry', $operator->hostingCountry, $released),
            ],
            'developer' => null === $this->optional($operator->developerCompany) ? null : [
                'company'     => $this->optional($operator->developerCompany),
                'street'      => $this->optional($operator->developerStreet),
                'postalCode'  => $this->optional($operator->developerPostalCode),
                'city'        => $this->optional($operator->developerCity),
                'countryCode' => $this->optional($operator->developerCountryCode),
                'phone'       => $this->masked('phone', $operator->developerPhone),
                'email'       => $this->masked('email', $operator->developerEmail),
                'url'         => $this->optional($operator->developerUrl),
            ],
        ] : null;
    }

    /** Public identity only, compared before masking; raw values remain inside the public mapper. */
    public function mobileUsesWhatsapp(?Operator $draft = null): bool
    {
        $operator = $draft ?? $this->site->operator();

        if (!$operator instanceof Operator || null === $operator->mobile || null === $operator->whatsapp) {
            return false;
        }
        $mobile = ContactNumber::canonical($operator->mobile, $operator->countryCode);

        return null !== $mobile && $mobile === ContactNumber::canonical($operator->whatsapp, $operator->countryCode);
    }

    /** @return array{kind: string, parts: list<string>}|null */
    private function masked(string $kind, ?string $value): ?array
    {
        if (null === $value || '' === trim($value)) {
            return null;
        }
        $masked = MaskedContact::fromValue($kind, $value);

        return ['kind' => $masked->kind, 'parts' => $masked->parts];
    }

    private function optional(?string $value): ?string
    {
        return null === $value || '' === trim($value) ? null : $value;
    }

    /** @return array<string, array{kind: string, parts: list<string>}> only the kinds the operator has made public, in the order of {@see ContactKind} */
    private function contacts(Operator $operator): array
    {
        $contacts = [];

        foreach (ContactKind::cases() as $kind) {
            $masked = $this->masked($kind->value, $kind->valueOf($operator));

            if (null !== $masked) {
                $contacts[$kind->value] = $masked;
            }
        }

        return $contacts;
    }

    /** @param list<string> $released */
    private function detail(string $field, ?string $value, array $released): ?string
    {
        return in_array($field, $released, true) ? $value : null;
    }

    /**
     * @param list<array<string, string>> $people
     *
     * @return list<string>
     */
    private function names(array $people, Operator $operator): array
    {
        $names = [];

        foreach ($people as $person) {
            $name = $this->name($person, $operator);

            if (null !== $name) {
                $names[] = $name;
            }
        }

        return $names;
    }

    /** @param array<string, string> $person only the name leaves; e-mail, phone and address of a person stay private */
    private function name(array $person, Operator $operator): ?string
    {
        return 'owner' === ($person['sameAs'] ?? null) ? ($operator->owner['name'] ?? null) : ($person['name'] ?? null);
    }
}
