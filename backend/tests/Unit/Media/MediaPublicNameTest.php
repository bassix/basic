<?php

declare(strict_types=1);

namespace App\Tests\Unit\Media;

use App\Core\Media\Application\MediaPublicName;
use App\Core\Media\Application\ReleaseMediaNames;
use App\Core\Media\Domain\ImageProfile;
use App\Core\Media\Domain\MediaAddress;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\ReleaseName;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ContentContacts;
use App\Core\Site\Application\SiteBrandReader;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MediaPublicNameTest extends TestCase
{
    /** @return iterable<string, array{0: string, 1: string, 2?: bool}> text, name, whether the text is German */
    public static function texts(): iterable
    {
        yield 'German letters in a German text' => ['Übergroße Straße', 'uebergrosse-strasse', true];

        yield 'the same letters in another language lose the dots only' => ['Übergroße Straße', 'ubergrosse-strasse'];

        yield 'Spanish: the dots mark a vowel of its own' => ['pingüino', 'pinguino'];

        yield 'Dutch' => ['Coördinatie van de reünie', 'coordinatie-van-de-reunie'];

        yield 'French' => ['Saül à Noël', 'saul-a-noel'];

        yield 'spaces, case and punctuation' => ['  Team 2024: Summer_party!  ', 'team-2024-summer-party'];

        yield 'a sign is no word of any language' => ['Tom & Jerry @ home', 'tom-jerry-home'];

        yield 'nor in a German text' => ['Müller & Söhne', 'mueller-soehne', true];

        yield 'accents' => ['Été à Paris, ŻÓŁĆ', 'ete-a-paris-zolc'];

        yield 'another script is transliterated' => ['Привет мир', 'privet-mir'];

        yield 'only symbols leave nothing' => ['🎉 !!! --', ''];

        yield 'markup and path characters' => ["<b>x</b>/../a\r\nb%2F", 'b-x-b-a-b-2f'];

        yield 'cut at a word' => [str_repeat('wort ', 30), rtrim(str_repeat('wort-', 16), '-')];

        yield 'one long word is cut hard' => [str_repeat('x', 200), str_repeat('x', 80)];

        yield 'a word that ends exactly at the limit stays' => [str_repeat('a', 80) . ' b', str_repeat('a', 80)];

        yield 'a short word in front of a very long one is not all that is left' => ['Zu ' . str_repeat('x', 100), 'zu-' . str_repeat('x', 77)];

        yield 'a typed file ending is dropped, the address adds its own' => ['Preisliste 2026.pdf', 'preisliste-2026', true];

        yield 'an image ending in capitals' => ['logo.PNG', 'logo'];

        yield 'the double ending of an archive' => ['module.tar.gz', 'module'];

        yield 'the word alone is no ending' => ['pdf', 'pdf'];

        yield 'nothing but an ending leaves nothing' => ['.zip', ''];
    }

    #[DataProvider('texts')]
    public function testTheRuleMakesLowerCaseWordsOfAtMostEightyCharacters(string $text, string $name, bool $german = false): void
    {
        self::assertSame($name, MediaPublicName::from($text, $german));
        self::assertTrue('' === $name || MediaAddress::validName($name));
    }

    public function testAnImageTakesTheEditedTitleThenTheAltTextThenTheKey(): void
    {
        $uploaded = ['de' => 'IMG 2231'];
        // The title an editor wrote, in the default language first.
        self::assertSame('sommerfest', MediaPublicName::suggest('image', ['en' => 'Party', 'de' => 'Sommerfest'], ['de' => 'Das Team'], 'team', 'IMG_2231.jpg', 'de'));
        // A title that is still the words of the file name is not an editor's: the alt text, which the release publishes anyway.
        self::assertSame('das-team', MediaPublicName::suggest('image', $uploaded, ['en' => 'The team', 'de' => 'Das Team'], 'team', 'IMG_2231.jpg', 'de'));
        self::assertSame('the-team', MediaPublicName::suggest('image', $uploaded, ['en' => 'The team', 'de' => ' '], 'team', 'IMG_2231.jpg', 'de'));
        self::assertSame('team-key-1', MediaPublicName::suggest('image', ['de' => '🎉'], ['de' => '!!!'], 'team-key_1', null, 'de'));
        self::assertSame('image', MediaPublicName::suggest('image', [], [], null, null, null));
        // Stored lists are JSON of unknown age: anything that is not a text is skipped.
        self::assertSame('image', MediaPublicName::suggest('image', ['de' => ['x'], 3 => null], ['de' => 7], null, null, 'de'));
    }

    /** No release writes an alt text (#2598), so the name of an image without one never holds a word of its file name. */
    public function testWithoutAnAltTextNoWordOfTheFileNameBecomesTheNameOfAnImage(): void
    {
        $uploaded = ['de' => 'IMG 2231'];
        self::assertSame('team-key-1', MediaPublicName::suggest('image', $uploaded, [], 'team-key_1', 'IMG_2231.jpg', 'de'));
        self::assertSame('image', MediaPublicName::suggest('image', $uploaded, [], null, 'IMG_2231.jpg', 'de'));
        self::assertSame('image', MediaPublicName::suggest('image', [], [], null, 'Team_photo.jpg', 'de'));
        self::assertSame('sommerfest', MediaPublicName::suggest('image', ['de' => 'Sommerfest'], [], null, 'IMG_2231.jpg', 'de'));
        // An alt text an editor accepted from the suggestion is stored like any other; it ranks behind a written text.
        self::assertSame('img-2231', MediaPublicName::suggest('image', $uploaded, ['de' => 'IMG 2231'], 'team-key_1', 'IMG_2231.jpg', 'de'));
    }

    public function testTheDefaultLanguageComesFirstThroughTitleAndAltTextAndASwitchedOffLanguageNever(): void
    {
        $site = new SiteLanguages(['de', 'en']);
        // German is the default: its untouched title is skipped, its alt text comes before the English title.
        self::assertSame('unser-team-2024', MediaPublicName::suggest('image', ['de' => 'IMG 2231', 'en' => 'Team photo'], ['de' => 'Unser Team 2024'], null, 'IMG_2231.jpg', 'de', $site));
        self::assertSame('team-photo', MediaPublicName::suggest('image', ['de' => 'IMG 2231', 'en' => 'Team photo'], ['de' => 'Unser Team 2024'], null, 'IMG_2231.jpg', 'en', $site));
        self::assertSame('team-photo', MediaPublicName::suggest('image', ['de' => 'IMG 2231', 'en' => 'Team photo'], ['fr' => 'Notre équipe'], null, 'IMG_2231.jpg', 'de', $site));
        // French is kept in the row but the site does not offer it: the public API does not know these texts (#1022).
        self::assertSame('team', MediaPublicName::suggest('image', ['fr' => 'Photo secrète'], ['fr' => 'Notre équipe'], 'team', null, 'de', $site));
        self::assertSame('photo-secrete', MediaPublicName::suggest('image', ['fr' => 'Photo secrète'], ['fr' => 'Notre équipe'], 'team', null, 'de', new SiteLanguages(['de', 'fr'])));
        self::assertSame('document', MediaPublicName::suggest('document', ['fr' => 'Tarifs'], [], null, null, 'de', $site));
        // Without a default language the order of the site decides.
        self::assertSame('party', MediaPublicName::suggest('image', ['de' => 'Fest', 'en' => 'Party'], [], null, null, null, new SiteLanguages(['en', 'de'])));
    }

    public function testEachTextFollowsTheRuleOfItsLanguageAndAKeyTheOneOfTheSite(): void
    {
        self::assertSame('gruesse-aus-koeln', MediaPublicName::suggest('image', ['de' => 'Grüße aus Köln'], [], null, null, 'de'));
        self::assertSame('grusse-aus-koln', MediaPublicName::suggest('image', ['en' => 'Grüße aus Köln'], [], null, null, 'de'), 'An English text is not German because the site is.');
        self::assertSame('pinguino', MediaPublicName::suggest('image', ['es' => 'Pingüino'], [], null, null, 'de'));
        self::assertSame('reunie', MediaPublicName::suggest('document', ['nl' => 'Reünie'], [], null, null, 'nl'));
        // A key has no language of its own. Its letters are plain already; the rule of the site is asked all the same.
        self::assertSame('gruesse', MediaPublicName::first([['Grüße', 'de']], 'image'));
        self::assertSame('grusse', MediaPublicName::first([['Grüße', null]], 'image'));
    }

    public function testANameWindowsCannotStoreGetsTheKindBehindIt(): void
    {
        self::assertSame('con-document', MediaPublicName::suggest('document', ['en' => 'CON'], [], null, null, 'en'));
        self::assertSame('aux-image', MediaPublicName::suggest('image', ['en' => 'aux'], [], null, null, 'en'));
        self::assertSame('lpt9-document', MediaPublicName::suggest('document', [], [], 'lpt9', null, 'en'));
        self::assertSame('nul-document', MediaPublicName::suggest('document', ['en' => 'NUL.pdf'], [], null, null, 'en'));
        self::assertSame('console', MediaPublicName::suggest('document', ['en' => 'Console'], [], null, null, 'en'));
        self::assertSame('com10', MediaPublicName::suggest('document', ['en' => 'COM10'], [], null, null, 'en'));
    }

    public function testADocumentTakesItsTitleThenItsKey(): void
    {
        self::assertSame('preisuebersicht', MediaPublicName::suggest('document', ['de' => 'Preisübersicht'], [], 'prices', 'Preisübersicht.pdf', 'de'));
        self::assertSame('katalog-2026', MediaPublicName::suggest('document', ['en' => 'Catalogue 2026', 'de' => 'Katalog 2026'], [], null, 'c.pdf', 'de'));
        self::assertSame('catalogue-2026', MediaPublicName::suggest('document', ['en' => 'Catalogue 2026', 'de' => 'Katalog 2026'], [], null, 'c.pdf', null));
        self::assertSame('prices', MediaPublicName::suggest('document', [], ['de' => 'never an alt text'], 'prices', null, 'de'));
        self::assertSame('document', MediaPublicName::suggest('document', [], [], null, 'x.pdf', 'de'));
        // The download adds `.tar.gz` again, so the untouched title of an archive loses its "tar".
        self::assertSame('download', MediaPublicName::suggest('document', ['en' => 'Download tar'], [], null, 'Download.tar.gz', 'en'));
        self::assertSame('download', MediaPublicName::suggest('document', ['en' => 'Download'], [], null, 'Download.tgz', 'en'));
        self::assertSame('my-tar', MediaPublicName::suggest('document', ['en' => 'My tar'], [], null, 'Download.tar.gz', 'en'));
        // A new release shows the name before it is public, so the untouched title may suggest it; the editor changes it.
        self::assertSame('kuendigung-mueller-2026', MediaPublicName::suggest('document', ['de' => 'Kündigung Müller 2026'], [], null, 'Kündigung Müller 2026.pdf', 'de'));
        self::assertSame('preisliste-2026', MediaPublicName::suggest('document', ['de' => 'Preisliste 2026'], [], null, 'Preisliste-2026.pdf', 'de'));
    }

    /** An alt text that only repeats the uploaded file name was not written by anybody: every written text comes first. */
    public function testAnAltTextThatRepeatsTheFileNameRanksBehindEveryWrittenText(): void
    {
        $site = new SiteLanguages(['de', 'en']);
        // The upload filled the German alt text with the file name; the editor wrote only the English one.
        self::assertSame('our-team', MediaPublicName::suggest('image', ['de' => 'IMG 2231'], ['de' => 'IMG 2231', 'en' => 'Our team'], null, 'IMG_2231.jpg', 'de', $site));
        self::assertSame('img-2231', MediaPublicName::suggest('image', ['de' => 'IMG 2231'], ['de' => 'IMG 2231'], 'team', 'IMG_2231.jpg', 'de', $site), 'The alt text is public with the release, so it still comes before the key.');

        // Names are compared, not texts: case, spaces, a typed ending and the dots of a title from before v3.2 change nothing.
        foreach (['img 2231', 'IMG_2231.JPG', ' Img  2231 ', 'IMG.2231'] as $title) {
            self::assertSame('team', MediaPublicName::suggest('image', ['de' => $title], [], 'team', 'IMG_2231.jpg', 'de', $site), $title);
        }
        self::assertSame('team', MediaPublicName::suggest('image', ['de' => 'Kündigung.Müller 2026'], [], 'team', 'Kündigung.Müller_2026.jpg', 'de', $site));
        self::assertSame('team', MediaPublicName::suggest('image', ['en' => 'Kündigung Müller 2026'], [], 'team', 'Kündigung_Müller_2026.jpg', 'de', $site), 'Also in the other spelling.');
        // A document shows its title with the link, also the untouched one: there the default language decides alone.
        self::assertSame('preise-final-2026', MediaPublicName::suggest('document', ['de' => 'Preise.Final 2026', 'en' => 'Price list'], [], null, 'Preise.Final_2026.pdf', 'de', $site));
        self::assertSame('price-list', MediaPublicName::suggest('document', ['de' => 'Preise.Final 2026', 'en' => 'Price list'], [], null, 'Preise.Final_2026.pdf', 'en', $site));
        self::assertSame('preise-final-2026', MediaPublicName::suggest('document', ['de' => 'Preise.Final 2026'], [], 'prices', 'Preise.Final_2026.pdf', 'de', $site));
    }

    /** R-95-05a: what the website masks in a text is never part of a name, by the same function. */
    public function testAnEMailAddressOrATelephoneNumberNeverBecomesPartOfAName(): void
    {
        $flyer = 'Flyer: call +49 211 7654321 or write to jane.doe@example.invalid';
        self::assertSame('Flyer: call  or write to ', ContentContacts::omit($flyer));
        self::assertSame('flyer-call-or-write-to', MediaPublicName::from($flyer));
        self::assertSame('flyer-call-or-write-to', MediaPublicName::suggest('image', [], ['en' => $flyer], null, null, 'en'));
        self::assertSame('buero', MediaPublicName::from('0221 123456 Büro', true));
        // Nothing but a contact leaves nothing, and the next text or the plain name is taken.
        self::assertSame('', MediaPublicName::from('jane.doe@example.invalid'));
        self::assertSame('card', MediaPublicName::suggest('image', ['en' => 'jane.doe@example.invalid'], ['en' => '+49 211 7654321'], 'card', null, 'en'));
        self::assertSame('image', MediaPublicName::suggest('image', ['en' => 'jane.doe@example.invalid'], [], null, null, 'en'));
        // Numbers that are no telephone number stay.
        self::assertSame('preisliste-01-2026', MediaPublicName::from('Preisliste 01.2026', true));
        self::assertSame('report-2026-12-23', MediaPublicName::from('Report 2026-12-23'));
    }

    /** A typed name is checked on its words by the function the website masks with, and no proposal fails that check. */
    public function testATypedNameWithATelephoneNumberIsRecognisedAndTheRuleNeverProposesOne(): void
    {
        foreach (['call-0211-7654321', '0049-211-7654321-office', 'tel-0211-7654321'] as $name) {
            self::assertTrue(MediaPublicName::holdsContact($name), $name);
        }

        foreach (['team-2024', 'sommerfest-07-2026', 'report-2026-12-23', 'img-20261223-101500', 'a', str_repeat('z', 80)] as $name) {
            self::assertFalse(MediaPublicName::holdsContact($name), $name);
        }
        // Dots hide the number from the look at the text; the look at the words of the name finds it.
        self::assertSame('Tel.0211.7654321', ContentContacts::omit('Tel.0211.7654321'));
        self::assertSame('tel', MediaPublicName::from('Tel.0211.7654321'));

        foreach (['Tel.0211.7654321', 'Flyer_0211_7654321_final', 'Ausgabe 05 2026 06', 'IMG_2231', 'Büro +49 (211) 7654321'] as $text) {
            self::assertFalse(MediaPublicName::holdsContact(MediaPublicName::from($text, true)), $text);
        }
    }

    /**
     * A site whose stored default language is switched off (#1022): its texts are not public, so none of them is a
     * name, also not first. Before, `order()` put the stored default in front whatever the site offers.
     */
    public function testAStoredDefaultLanguageThatIsSwitchedOffIsNoSourceOfAName(): void
    {
        $offered = new SiteLanguages(['de', 'en']);
        self::assertSame(['de', 'en'], MediaPublicName::order('fr', ['de', 'en']));
        self::assertSame(['en', 'de'], MediaPublicName::order('en', ['de', 'en']), 'An offered default still comes first.');
        self::assertSame(['de', 'en'], MediaPublicName::order(null, ['de', 'en']));
        $private = ['fr' => 'Licenciement Dupont canary', 'en' => 'Summer party'];
        self::assertSame('summer-party', MediaPublicName::suggest('image', $private, [], 'team', 'IMG_2231.jpg', 'fr', $offered));
        self::assertSame('summer-party', MediaPublicName::suggest('document', $private, [], 'team', 'IMG_2231.pdf', 'fr', $offered));
        self::assertSame('our-team', MediaPublicName::suggest('image', ['fr' => 'Licenciement Dupont canary'], ['fr' => 'Dupont canary', 'en' => 'Our team'], null, 'IMG_2231.jpg', 'fr', $offered));
        // Only the switched-off language has a text: the key, else the plain name, and never the French words.
        self::assertSame('team', MediaPublicName::suggest('image', ['fr' => 'Licenciement Dupont canary'], ['fr' => 'Dupont canary'], 'team', null, 'fr', $offered));
        self::assertSame('document', MediaPublicName::suggest('document', ['fr' => 'Licenciement Dupont canary'], [], null, null, 'fr', $offered));

        // The service every screen asks, with the site as it is stored.
        $site = self::createStub(SiteBrandReader::class);
        $site->method('__invoke')->willReturn(null);
        $names = new ReleaseName($site, $offered);
        self::assertSame('summer-party', $names->preview('image', $private, [], null, null, 'fr'));
        self::assertStringNotContainsString('dupont', MediaPublicName::suggest('image', $private, ['fr' => 'Dupont canary'], null, null, 'fr', $offered));
    }

    /** One check for every name that comes in: the field, a release, the bulk actions, a publication and its plan. */
    public function testANameThatIsSentIsRefusedForItsFormAndForWhatTheWebsiteMasks(): void
    {
        foreach (['harbour', 'a', 'team-2024', 'image', 'document', 'con-document', str_repeat('a', 80)] as $name) {
            self::assertNull(MediaPublicName::refusal($name), $name);
        }

        foreach (['', 'Harbour', 'harbour view', 'harbour_view', '-harbour', 'harbour-', 'har--bour', 'con', 'nul', str_repeat('a', 81), 'hafen-ä', null, 7, ['harbour']] as $name) {
            self::assertSame('invalid', MediaPublicName::refusal($name), json_encode($name, JSON_THROW_ON_ERROR));
        }

        foreach (['0211-7654321', 'call-0211-7654321', '0049-211-7654321-office'] as $name) {
            self::assertSame('contact_data', MediaPublicName::refusal($name), $name);
        }
        // The rule never proposes what the check refuses: the digits of a file name leave no name at all.
        self::assertSame('', MediaPublicName::from('0211_7654321'));
        self::assertSame('image', MediaPublicName::suggest('image', ['en' => '0211_7654321'], ['en' => '0211_7654321'], null, '0211_7654321.jpg', 'en'));
    }

    /** The names of a publication request and of a stored plan (#2596). */
    public function testTheNamesOfAPublicationAreReadStrictlyAndAStoredPlanKeepsOnlyWhatIsStillAName(): void
    {
        $one = '019A5BA0-0000-7000-8000-000000000001';
        $two = '019a5ba0-0000-7000-8000-000000000002';
        self::assertSame([], ReleaseMediaNames::of([]));
        self::assertSame([], ReleaseMediaNames::of([['id' => $one, 'version' => 1]]), 'An entry without a name names nothing.');
        self::assertSame([strtolower($one) => 'harbour'], ReleaseMediaNames::of([['id' => $one, 'version' => 1, 'name' => 'harbour'], ['id' => $two, 'version' => 3]]));

        foreach (['Harbour', '', 'call-0211-7654321', null, 7] as $name) {
            self::assertNull(ReleaseMediaNames::of([['id' => $one, 'version' => 1, 'name' => $name]]), json_encode($name, JSON_THROW_ON_ERROR));
        }
        // A plan is stored data: a plan from before names existed has none, and nothing in it is trusted.
        self::assertSame([], ReleaseMediaNames::planned(null, [$two]));
        self::assertSame([], ReleaseMediaNames::planned('harbour', [$two]));
        self::assertSame([$two => 'harbour'], ReleaseMediaNames::planned([$two => 'harbour', strtolower($one) => 'not-in-this-release', 'x' => 'y', 4 => 'z'], [$two]));
        self::assertSame([], ReleaseMediaNames::planned([$two => 'A Harbour'], [$two]));
        self::assertSame([], ReleaseMediaNames::planned([$two => 'call-0211-7654321'], [$two]));
        self::assertSame([], ReleaseMediaNames::planned([$two => ['harbour']], [$two]));
    }

    public function testOnlyNamesOfTheStoredFormAreValid(): void
    {
        foreach ([MediaAddress::IMAGE, MediaAddress::DOCUMENT, '2024', 'team-2024', 'a', str_repeat('z', 80), '1600', 'x-1600'] as $name) {
            self::assertTrue(MediaAddress::validName($name), $name);
        }

        // A name Windows cannot store is no name, whoever gives it: the rule, the field or a content set.
        foreach (['', '-a', 'a-', 'a--b', 'A', 'ä', 'a.b', 'a/b', 'a b', 'a%2Fb', "a\n", str_repeat('z', 81), 'con', 'nul', 'aux', 'prn', 'com1', 'lpt9'] as $bad) {
            self::assertFalse(MediaAddress::validName($bad), $bad);
        }
        self::assertTrue(MediaAddress::validName('con-document'));
        self::assertTrue(MediaAddress::validName('com10'));
        self::assertSame(80, MediaAddress::NAME_MAX, 'The column `media_asset.public_name` holds 80 characters: lengthen it in a migration before this number grows.');
        self::assertSame(MediaAddress::NAME_MAX, MediaPublicName::MAX);
        self::assertSame('[a-z0-9][a-z0-9-]{0,79}', MediaPublicName::ROUTE);
    }

    public function testAnUnnamedMediumHasThePlainAddressAndAStoredNameOfAnotherFormCountsAsNone(): void
    {
        $hash = str_repeat('a', 64);
        // Without a name the address is the plain one, as it was before names existed.
        self::assertSame('/media/id/v2-' . $hash . '/1600.webp', MediaAddress::image('id', 'v2-' . $hash, null, 1600));
        self::assertSame(MediaAddress::stored('id', 'v2-' . $hash, 1600), MediaAddress::image('id', 'v2-' . $hash, null, 1600));
        self::assertSame('/media/id/v2-' . $hash . '/team-2024-1600.webp', MediaAddress::image('id', 'v2-' . $hash, 'team-2024', 1600));
        self::assertSame('/media/id/d1-' . $hash . '/document.pdf', MediaAddress::document('id', 'd1-' . $hash, null, 'application/pdf'));
        self::assertSame('/media/id/d1-' . $hash . '/prices.tgz', MediaAddress::document('id', 'd1-' . $hash, 'prices', 'application/gzip'));
        self::assertNull(MediaAddress::document('id', 'd1-' . $hash, 'prices', 'text/html'));
        self::assertSame('/media/id/v1-' . $hash . '/1600.webp', MediaAddress::stored('id', 'v1-' . $hash, 1600));

        // A stored name no route would accept, written past the application, never makes a dead address or a header of its own.
        foreach (['Team A', "a\r\nX-Injected: 1", '../etc', 'a/b', ''] as $stored) {
            self::assertSame('/media/id/v2-' . $hash . '/1600.webp', MediaAddress::image('id', 'v2-' . $hash, $stored, 1600));
            self::assertSame('/media/id/d1-' . $hash . '/document.pdf', MediaAddress::document('id', 'd1-' . $hash, $stored, 'application/pdf'));
        }
    }

    /** The address in `variants` is an identity: with a name in it the profile would be unknown, and previews and release gone. */
    public function testANameNeverReachesTheStoredVariantsAndTheProfileSurvivesARename(): void
    {
        $asset = new MediaAsset('019a5ba0-0000-7000-8000-000000000096', str_repeat('a', 64));
        $asset->addVariant(480, 240, 123, ImageProfile::CURRENT);
        $asset->markReady();
        $stored = $asset->variants;
        $profile = $asset->profile();
        self::assertNotNull($profile);
        self::assertNull($asset->publicName);
        $released = [['name' => 'w480', 'mime' => 'image/webp', 'width' => 480, 'height' => 240, 'bytes' => 123, 'checksum' => str_repeat('b', 64)]];
        $asset->alt = ['en' => 'A logo'];
        $asset->decideRelease($released, []);
        // A medium released without a name, as every medium from before the upgrade, has the plain address.
        self::assertSame('/media/' . $asset->id . '/' . $profile . '/480.webp', $asset->toItem()['publicUrl']);

        foreach (['team-2024', 'second-name', 'team-2024'] as $name) {
            $version = $asset->version;
            $asset->name($name);
            self::assertSame($name, $asset->publicName);
            self::assertSame($version, $asset->version, 'Naming alone is no new version; the caller decides.');
            self::assertSame('/media/' . $asset->id . '/' . $profile . '/' . $name . '-480.webp', $asset->toItem()['publicUrl']);
            self::assertSame($stored, $asset->variants);
            self::assertSame('/media/' . $asset->id . '/' . $profile . '/480.webp', $asset->variants[0]['url']);
            self::assertSame($profile, $asset->profile());
            self::assertTrue($asset->toItem()['releaseCurrent']);
        }
        $asset->decideRelease(null, []);
        self::assertSame('team-2024', $asset->publicName, 'A withdrawn medium keeps its name for the next release.');
        self::assertNull($asset->toItem()['publicUrl']);

        foreach (['', 'Team', 'a--b', '-a', 'a/b', str_repeat('z', 81)] as $bad) {
            try {
                $asset->name($bad);
                self::fail('An invalid name was stored: ' . $bad);
            } catch (\InvalidArgumentException) {
                self::assertSame('team-2024', $asset->publicName);
            }
        }
    }

    public function testADocumentAddressCarriesItsNameAndTheOldHelperStillBuildsTheFormWithoutOne(): void
    {
        $asset = new MediaAsset('019a5ba0-0000-7000-8000-000000000097', str_repeat('c', 64), 'document');
        $asset->mime = 'application/pdf';
        $asset->markReady();
        $asset->name('preisuebersicht');
        $asset->title = ['en' => 'Prices'];
        $asset->decideRelease([['name' => 'document', 'mime' => 'application/pdf', 'width' => 0, 'height' => 0, 'bytes' => 9, 'checksum' => $asset->hash]], []);
        $profile = 'd1-' . $asset->hash;
        self::assertSame('/media/' . $asset->id . '/' . $profile . '/preisuebersicht.pdf', $asset->toItem()['publicUrl']);
        self::assertSame('/media/' . $asset->id . '/' . $profile . '/document.pdf', \App\Core\Media\Domain\DocumentProfile::path($asset->id, $profile, 'application/pdf'));
        self::assertSame($asset->toItem()['publicUrl'], \App\Core\Media\Domain\DocumentProfile::path($asset->id, $profile, 'application/pdf', $asset->publicName));
    }
}
