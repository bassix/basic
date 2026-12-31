<?php

declare(strict_types=1);

namespace App\Core\Customers\Application\Person;

/**
 * For a provider of `CustomerRecords` that has something for the file of one contact person of a company (R-31-130, #3060). That
 * file is handed to the person who asked, and a text that staff or somebody else typed can speak of a colleague. So a section
 * holds only fields with a meaning of their own and the person's own words, found by the id of the person. A provider without
 * this interface is not in that file.
 */
interface PersonFacts
{
    /**
     * As `CustomerRecords::export()`, without any text or name that staff or somebody else typed.
     *
     * @return array<string, mixed>
     */
    public function facts(PersonId $person, ?\DateTimeImmutable $since): array;

    /**
     * Every text about the person that `facts()` leaves out, whole and in one line. Staff read it beside the download and decide
     * what is the person's, and copy it for them: so `$since` counts as for `facts()`, and what `facts()` leaves out for the moment it was created
     * is not here either (R-31-132). An empty list says that there is none.
     *
     * @return list<array{place: string, value: string}> `place` says where it stands, such as `registration`
     */
    public function typedByOthers(PersonId $person, ?\DateTimeImmutable $since): array;
}
