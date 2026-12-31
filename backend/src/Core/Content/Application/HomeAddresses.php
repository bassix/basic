<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

/** Public owners of the localized root address; an absent language has no home. */
interface HomeAddresses
{
    /** @return list<string> */
    public function languages(): array;

    /** The languages the site currently serves (a configured language the operator switched off is not among them).
     * @return list<string> */
    public function enabled(): array;

    /** Null delegates to the legacy model.
     * @return array<string, 'page'|'builtin'>|null */
    public function resolve(): ?array;

    /**
     * The same owners with what the published projection already carries: the Page at the address and the revision of
     * its published language state (a builtin entry has no Page and revision 0). Published state only; no working copy.
     *
     * @return array<string, array{owner: 'page'|'builtin', page: ?string, revision: int}>|null
     */
    public function detail(): ?array;
}
