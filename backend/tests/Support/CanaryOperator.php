<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\OperatorAddress;
use App\Core\Site\Domain\OperatorContact;
use App\Core\Site\Domain\OperatorDeveloper;
use App\Core\Site\Domain\OperatorPeople;
use App\Core\Site\Domain\OperatorPerson;
use App\Core\Site\Domain\OperatorRouting;

/**
 * Operator with a unique canary in every field (R-95-60). `visible` canaries belong to the public allowlist and must
 * appear in the public views; `hidden` canaries (internal, transport, public contact values, private person data)
 * must appear nowhere (plain, reversed or Base64). The four public contact values are hidden canaries too: they may
 * leave the server only as `MaskedContact` parts, and `contacts` names them (kind => value) for the positive decode check.
 * The website is public plain text and therefore compared as a value, not listed in `visible` (JSON escapes its slashes).
 */
final readonly class CanaryOperator
{
    /**
     * @param list<string>          $visible
     * @param list<string>          $hidden
     * @param array<string, string> $contacts
     */
    private function __construct(public Operator $operator, public array $visible, public array $hidden, public array $contacts)
    {
    }

    /**
     * Conditional details follow the matrix `config/operator-rules.yaml`: register fields only for register-based legal
     * forms (here `gmbh`), the responsible person and address only for the editorial offering. A value that the rule does not
     * release is a hidden canary.
     */
    public static function create(string $legalForm = 'gmbh', string $offering = 'editorial', ?string $website = null, bool $developer = false): self
    {
        $visible = [];
        $hidden = [];
        $public = static function (string $field) use (&$visible): string {
            return $visible[] = 'canary-' . $field . '-' . bin2hex(random_bytes(4));
        };
        $conditional = static function (string $field, bool $released) use (&$visible, &$hidden): string {
            $canary = 'canary-' . $field . '-' . bin2hex(random_bytes(4));

            if ($released) {
                $visible[] = $canary;
            } else {
                $hidden[] = $canary;
            }

            return $canary;
        };
        $responsibleName = $conditional('responsiblePersonName', 'editorial' === $offering);
        $responsibleAddress = $conditional('responsibleAddress', 'editorial' === $offering);
        $register = 'gmbh' === $legalForm;
        $editorial = 'editorial' === $offering;
        $private = static function (string $field) use (&$hidden): string {
            return $hidden[] = 'canary-' . $field . '-' . bin2hex(random_bytes(4)) . '@private.invalid';
        };

        $contacts = ['email' => $private('publicEmail'), 'phone' => $private('publicPhone'), 'mobile' => $private('mobile'), 'whatsapp' => $private('whatsapp'), 'fax' => $private('fax')];

        $developerUrl = 'canary-developer-url-' . strtr(bin2hex(random_bytes(4)), '0123456789', 'ghijklmnop');

        if ($developer) {
            $visible[] = $developerUrl;
        }

        $developerPhone = '+64 21 ' . random_int(1000000, 9999999);
        $developerEmail = $developer ? $private('developerEmail') : null;

        if ($developer) {
            $hidden[] = $developerPhone;
        }

        $operator = new Operator(
            OperatorEdit::policy(),
            legalName: $public('legalName'),
            legalForm: \in_array($legalForm, OperatorEdit::policy()->legalForms(), true) ? $legalForm : 'other',
            offering: $offering,
            address: new OperatorAddress($public('street'), $public('houseNumber'), $public('postalCode'), $public('city'), 'DE', $public('addressSuffix'), $public('region')),
            people: new OperatorPeople(
                new OperatorPerson($public('ownerName'), $private('ownerAddress'), $private('ownerEmail'), $private('ownerPhone')),
                [new OperatorPerson($public('representativeName'), null, $private('representativeEmail'))],
                new OperatorPerson($public('contactPersonName'), null, null, $private('contactPersonPhone')),
                new OperatorPerson($responsibleName, null, $private('responsiblePersonEmail')),
                $responsibleAddress,
            ),
            contact: new OperatorContact($contacts['email'], $contacts['phone'], $contacts['mobile'], $contacts['whatsapp'], $contacts['fax'], $website ?? 'https://canary-website-' . strtr(bin2hex(random_bytes(4)), '0123456789', 'ghijklmnop') . '.example.org'),
            routing: new OperatorRouting([$private('contactRecipient')], [$private('systemRecipient')], $private('fromAddress'), $private('bounceAddress'), $private('publicReplyAddress'), [$private('moderationRecipient')], $private('dpoEmail')),
            hostingProvider: $public('hostingProvider'),
            hostingCountry: 'DE',
            tradeName: $public('tradeName'),
            registerCourt: $conditional('registerCourt', $register),
            registerNumber: $conditional('registerNumber', $register),
            vatId: $public('vatId'),
            economicId: $public('economicId'),
            supervisoryAuthority: $public('supervisoryAuthority'),
            professionalInfo: $public('professionalInfo'),
            dpoName: $public('dpoName'),
            developer: $developer ? new OperatorDeveloper(
                $public('developerCompany'),
                $public('developerStreet'),
                $public('devPostcode'),
                $public('developerCity'),
                'NZ',
                $developerPhone,
                $developerEmail,
                'https://' . $developerUrl . '.example.org',
            ) : null,
        );
        // An unknown legal form is a legacy value that the model refuses to build; the views must still treat it conservatively.
        OperatorEdit::plant($operator, 'legalForm', $legalForm);

        // The model clears conditional values that the rules do not release; a legacy row can still hold them, and the views must not publish them.
        if (!$editorial) {
            OperatorEdit::plant($operator, 'responsiblePerson', ['name' => $responsibleName, 'address' => null, 'email' => null, 'phone' => null]);
            OperatorEdit::plant($operator, 'responsibleAddress', $responsibleAddress);
        }

        return new self($operator, $visible, $hidden, $contacts);
    }

    /** @return list<string> the canary itself, reversed, Base64 and reversed Base64 */
    public static function variants(string $canary): array
    {
        return [$canary, strrev($canary), base64_encode($canary), base64_encode(strrev($canary))];
    }
}
