<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\OperatorFooterSnapshot;
use App\Core\Shared\Domain\PublicBaseUrl;
use App\Core\Shared\Module\ModuleRegistry;

final readonly class GetOperatorMailFooter implements OperatorMailFooter
{
    public function __construct(
        private GetPublicOperator $operator,
        private PublicContacts $contacts,
        private LegalContent $legal,
        private ModuleGate $modules,
        private string $publicBaseUrl = '',
        private ?SiteRepository $site = null,
    ) {
    }

    public function __invoke(array $locales): ?OperatorFooterSnapshot
    {
        $operator = ($this->operator)();

        if (null === $operator) {
            return null;
        }
        $contacts = [];

        foreach ([ContactKind::Email, ContactKind::Phone, ContactKind::Mobile, ContactKind::Whatsapp] as $kind) {
            if (isset($operator['contacts'][$kind->value])) {
                // R-95-03 masks web output. Mail links need real values, restricted to the same public release list.
                $value = $this->contacts->value($kind);

                if (null !== $value && '' !== trim($value)) {
                    $contacts[$kind->value] = $value;
                }
            }
        }

        if (null !== $operator['website']) {
            $contacts['website'] = $operator['website'];
        }
        $address = $operator['address'];
        $lines = [];
        $links = [];
        $terms = true === $this->site?->settings()?->legalTerms;

        foreach ($locales as $locale) {
            $form = $this->legal->labels($locale)['legalForm'][$operator['legalForm']] ?? $operator['legalForm'];
            $name = mb_strtolower(trim($operator['legalName']));

            if (str_ends_with($name, mb_strtolower($form)) || str_ends_with($name, mb_strtolower($operator['legalForm']))) {
                $form = null;
            }
            $code = $address['countryCode'] ?? '';
            $country = class_exists(\Locale::class) && 1 === preg_match('/^[A-Z]{2}$/', $code) ? \Locale::getDisplayRegion('und-' . $code, $locale) : $code;
            $country = false === $country || '' === $country ? $code : $country;
            $lines[$locale] = array_values(array_filter([
                $operator['legalName'], $form,
                trim(($address['street'] ?? '') . ' ' . ($address['houseNumber'] ?? '')),
                $address['addressSuffix'],
                trim(($address['postalCode'] ?? '') . ' ' . ($address['city'] ?? '')),
                $address['region'], $country,
            ], static fn (?string $line): bool => null !== $line && '' !== trim($line)));

            // Public legal pages live directly below the locale. Never derive URLs from a request or contact field.
            $base = rtrim($this->publicBaseUrl, '/');

            if (PublicBaseUrl::isValid($this->publicBaseUrl)) {
                foreach (SystemPagePaths::forLocale($locale, $this->modules->isActive(ModuleRegistry::CONTACT), $terms) as $page => $path) {
                    $links[$locale . '/' . $page] = $base . $path;
                }
            }
        }

        $details = array_filter([
            'seat'            => $address['city'],
            'owner'           => $operator['owner'],
            'representatives' => implode(', ', array_filter($operator['representatives'], static fn (string $name): bool => '' !== trim($name))),
            'registerCourt'   => $operator['details']['registerCourt'],
            'registerNumber'  => $operator['details']['registerNumber'],
            'vatId'           => $operator['details']['vatId'],
        ], static fn (?string $value): bool => null !== $value && '' !== trim($value));

        return new OperatorFooterSnapshot($lines, $contacts, $details, $links);
    }
}
