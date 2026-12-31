<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactAttachmentPolicy;
use App\Core\Contact\Application\ContactAttachmentView;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

/** The configuration of attachments (#1027): off in the starter, limits clamped to hard ceilings, unknown types dropped. */
#[Group('critical')]
final class ContactAttachmentPolicyTest extends TestCase
{
    public function testTheStarterShipsAttachmentsOffWithPdfThreeFilesAndTenMebibytes(): void
    {
        $services = Yaml::parseFile(\dirname(__DIR__, 3) . '/config/services.yaml');
        $policy = new ContactAttachmentPolicy($services['parameters']['app.contact.attachments']);

        self::assertFalse($policy->enabled);
        self::assertSame([3, 10 * 1024 * 1024, ['pdf']], [$policy->maxFiles, $policy->maxBytes, $policy->types]);
    }

    public function testLimitsAreClampedAndTypesAreNormalizedToTheAllowlist(): void
    {
        $policy = new ContactAttachmentPolicy(['enabled' => true, 'max_files' => 500, 'max_bytes' => 10 ** 12, 'types' => ['PDF', '.pdf', 'XLSX', 'dwg']]);

        self::assertTrue($policy->enabled);
        self::assertSame([ContactAttachmentPolicy::FILES_CEILING, ContactAttachmentPolicy::BYTES_CEILING, ['pdf', 'xlsx', 'dwg']], [$policy->maxFiles, $policy->maxBytes, $policy->types]);
        self::assertTrue($policy->allows('PDF'));
        self::assertTrue($policy->allows('xlsx'));
        self::assertFalse($policy->allows('docx'), 'A type the build-out did not list stays off.');
        self::assertFalse($policy->allows('exe'));

        $low = new ContactAttachmentPolicy(['enabled' => true, 'max_files' => 0, 'max_bytes' => -5, 'types' => ['pdf']]);
        self::assertSame([1, 1], [$low->maxFiles, $low->maxBytes]);
    }

    public function testATypeWithoutAContentCheckIsNeverSilentlyDropped(): void
    {
        foreach (['exe', 'html', 'xlsm', 7] as $type) {
            try {
                new ContactAttachmentPolicy(['enabled' => true, 'types' => ['pdf', $type]]);
                self::fail('The type must be refused.');
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
    }

    public function testEnabledWithoutAUsableTypeStaysOffAndAnythingButTrueDoesNotEnable(): void
    {
        self::assertFalse(new ContactAttachmentPolicy(['enabled' => true, 'types' => []])->enabled);
        self::assertFalse(new ContactAttachmentPolicy(['enabled' => 'yes', 'types' => ['pdf']])->enabled);
        self::assertFalse(new ContactAttachmentPolicy([])->enabled);
    }

    public function testTheMailLineNamesTypeAndSize(): void
    {
        self::assertSame('plan.pdf (application/pdf, 1 KB)', new ContactAttachmentView('i', 'plan.pdf', 'application/pdf', 10)->line());
        self::assertSame('plan.pdf (application/pdf, 2.5 MB)', new ContactAttachmentView('i', 'plan.pdf', 'application/pdf', 2621440)->line());
    }
}
