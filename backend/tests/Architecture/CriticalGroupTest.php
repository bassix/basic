<?php

declare(strict_types=1);

namespace App\Tests\Architecture;

use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/**
 * The tier `critical` (#1057, #1064, docs/ci.md "Backend test tiers"): the PHPUnit group a pull request to develop
 * always runs. Selection rule:
 *
 * - every class under tests/Unit is critical (fast domain tests, seconds in total);
 * - every other critical class is named in CRITICAL below, under the risk it covers. The list is complete: a class with
 *   `#[Group('critical')]` that is not listed, and a listed class without the group, both fail this test. Adding a test
 *   to the tier is therefore one attribute plus one line here, reviewed in the same diff; there is no count to adjust;
 * - the slow or multi-process classes (Parallel*, PagesApi, SetDemo, Deptrac gate, media regeneration and similar) stay
 *   in the full run, which PRs to main, the nightly run and manual runs execute unchanged.
 *
 * A test moves between the tiers by adding or removing the attribute and the line; it is never deleted or skipped.
 * Time is the only budget (180 s warning of bin/check/backend-test.sh and the nightly timing).
 */
#[Group('critical')]
final class CriticalGroupTest extends TestCase
{
    /** @var array<string, list<string>> risk area => classes below tests/ without the .php suffix */
    private const array CRITICAL = [
        'authentication' => [
            'Functional/Identity/LoginTest',
            'Functional/Identity/InstallationCookiesTest',
            'Functional/Identity/LoginBudgetTest',
            'Functional/Identity/CustomerSignInTest',
            'Functional/Identity/AccountEmailChangeTest',
            'Functional/Identity/AccountDataTest',
            'Functional/Customers/AddressErasureTest',
            'Functional/Customers/CombinedCustomerDirectoryTest',
            'Functional/Identity/MailTracesTest',
            'Functional/Identity/ResetMailErasureTest',
            'Functional/Comment/CommentNoticeErasureTest',
            'Functional/Contact/AssignmentNoticeErasureTest',
            'Functional/Comment/CustomerCommentTest',
            'Functional/Identity/AccountExportStreamTest',
            'Functional/Identity/AccountSignInRaceTest',
            'Functional/Identity/CustomerSelfServiceTest',
            'Functional/Identity/CustomerRegistrationTest',
            'Functional/Identity/CustomerLoginBudgetTest',
            'Functional/Identity/CustomerStatelessFirewallTest',
            'Functional/Identity/PasswordRecoveryTest',
            'Functional/Identity/SessionRevocationTest',
            'Functional/Identity/AccountChangeOnItsWayTest',
            'Functional/Identity/CustomerAccessRemovalTest',
            'Functional/Identity/SessionStateTest',
            'Functional/Identity/CreateAdminCommandTest',
            'Functional/Identity/EnsureStaffCommandTest',
            'Integration/Identity/PasswordHasherTest',
            'Integration/Identity/EmailChangeMigrationTest',
            'Integration/Identity/AccountDataMigrationTest',
            'Integration/Customers/LegacyRenameTest',
            'Integration/Customers/CustomerModelMigrationTest',
            'Integration/Customers/CustomerNumberTriggersTest',
            'Integration/Customers/PersonSchemaTest',
            'Integration/Identity/ConcurrentPasswordChangeTest',
            'Integration/Identity/StaffSessionHandlerTest',
            'Functional/Customers/PersonCustomersTest',
            'Functional/Customers/CompanyCustomersTest',
            'Functional/Customers/ContactDetailTest',
            'Integration/Customers/CustomerRouteModesTest',
            'Integration/Customers/PersonRetentionTest',
            'Integration/Customers/PersonLastGuardsTest',
            'Functional/CustomerAccount/CustomerSignInTest',
            'Functional/CustomerAccount/CustomerAreaSeparationTest',
            'Functional/CustomerAccount/CustomerSignInRaceTest',
            'Functional/CustomerAccount/CustomerDevicesTest',
            'Functional/CustomerAccount/CustomerDetailsTest',
            'Functional/CustomerAccount/CustomerChangeOnItsWayTest',
            'Functional/CustomerAccount/CustomerClosingTest',
            'Functional/CustomerAccount/HiddenCompanyTest',
            'Functional/CustomerAccount/NewHolderTest',
            'Functional/CustomerAccount/OwnCompanyTest',
            'Functional/CustomerAccount/CustomerOwnCommentTest',
            'Functional/CustomerAccount/MovedPersonTest',
            'Functional/CustomerAccount/SecondPersonTest',
            'Functional/Customers/CustomerErasureReplayTest',
            'Functional/Customers/CompanyPersonErasureTest',
            'Functional/Customers/CustomerReplayIsolationTest',
            'Integration/CustomerAccount/CustomerSessionHandlerTest',
            'Integration/CustomerAccount/KeptDeviceTest',
            'Functional/CustomerAccount/SelfRegistrationTest',
            'Functional/CustomerAccount/RegistrationRedemptionTest',
            'Functional/CustomerAccount/RegistrationAdministrationTest',
            'Integration/CustomerAccount/RegistrationStoreTest',
            'Integration/CustomerAccount/RegistrationRetentionTest',
            'Integration/CustomerAccount/RegistrationLockOrderTest',
            'Functional/CustomerAccount/CustomerInvitationAcceptanceTest',
            'Functional/CustomerAccount/CustomerPasswordResetTest',
            'Functional/CustomerAccount/CustomerCredentialFormTest',
        ],
        'authorisation' => [
            'Functional/Identity/AdminAccessTest',
            'Functional/Identity/CustomerReachesNoAdminTest',
            'Functional/Identity/CustomerStaffBoundaryTest',
            'Functional/Identity/CustomerModuleOffTest',
            'Functional/Identity/CustomerDirectoryTest',
            'Functional/Identity/CustomerActionsTest',
            'Functional/Identity/CustomerInvitationTest',
            'Integration/Customers/CustomerRelatedRecordsTest',
            'Functional/Customers/PersonAddressTest',
            'Functional/CustomerAccount/CustomerAreaUnavailableTest',
            'Functional/CustomerAccount/CustomerAccountPagesTest',
            'Functional/CustomerAccount/CustomerInvitationTest',
            'Functional/CustomerAccount/CustomerAccessTest',
            'Functional/Customers/PersonExportTest',
            'Integration/CustomerAccount/CustomerAreaRouteTest',
            'Functional/CustomerAccount/CustomerAddressRoutesTest',
            'Architecture/ModuleIdsTest',
            'Architecture/ModuleJobsTest',
            'Architecture/ModuleMailTest',
            'Functional/Shared/ModuleApiTest',
            'Functional/Shared/ModuleDataTest',
            'Functional/Shared/ModuleOffContractTest',
            'Functional/Shared/ProjectModuleContractTest',
            'Integration/Site/RetainedModuleDisclosureTest',
            'Functional/Identity/StaffAccessTest',
            'Functional/Identity/UsersTest',
            'Functional/Identity/StaffPagingTest',
            'Integration/Identity/PermissionMatrixTest',
            'Integration/Identity/V4PermissionMatrixTest',
            'Integration/Identity/FreshActionsTest',
        ],
        'tokens' => [
            'Functional/Identity/InvitationAcceptanceTest',
            'Functional/Identity/InvitationCheckTest',
            'Functional/Identity/StaffInvitationTest',
            'Functional/Shared/CsrfMatrixTest',
            'Functional/Shared/FormTokenTest',
            'Integration/Shared/AntiSpam/AntiSpamChainKernelTest',
            'Integration/Shared/AntiSpam/ParallelLimiterTest',
            'Integration/Shared/DbalLimiterStorageTest',
        ],
        'masking and contracts' => [
            'Functional/Site/ContentSummaryPostsV3Test',
            'Functional/Site/ContentSummaryPostsV4Test',
            'Functional/Blog/BlogReadContractsTest',
            'Functional/Blog/ContentContactCanaryTest',
            'Functional/Blog/VisibilityPeriodTest',
            'Functional/Shared/ApiSecurityHeadersTest',
            'Functional/Shared/HealthTest',
            'Functional/Shared/ScheduleStatusTest',
            'Functional/Shared/ProblemJsonTest',
            'Integration/Shared/PublicDataEndpointReportTest',
            'Functional/Site/GreetingTest',
            'Functional/Site/LegalCanaryMatrixTest',
            'Functional/Site/LegalCanaryTest',
            'Functional/Site/LegalPageTest',
            'Functional/Site/NavigationApiTest',
            'Functional/Site/OperatorCanaryTest',
            'Functional/Site/OperatorMailRoutingCanaryTest',
            'Functional/Site/OperatorTest',
            'Functional/Site/SiteTest',
            'Integration/Scaffold/ExceptionLogCanaryTest',
            'Integration/Scaffold/LogCanaryTest',
            'Integration/Scaffold/ScaffoldPackagesTest',
            'Integration/Shared/EditorialHtmlTest',
            'Integration/Shared/MailCheckCommandTest',
            'Integration/Shared/MarkdownRendererTest',
            'Integration/Shared/MessengerConfigTest',
            'Integration/Shared/QueuedMessageDeadlockTest',
            'Functional/Shared/ContentionAnswerTest',
            'Integration/Shared/SchedulerProviderTest',
            'Integration/Shared/WorkerStorageTest',
            'Integration/Site/LegalMarkdownTest',
            'Integration/Site/LegalRevisionsTest',
            'Integration/Site/LockDefaultTest',
            'Integration/Site/OpenApiTest',
            'Integration/Site/ResetStarterThemeCommandTest',
            'Integration/Site/SettingsWritersTest',
        ],
        'privacy and telemetry' => [
            'Functional/Site/UsageSettingsTest',
            'Functional/Site/CookieNoticeApiTest',
            'Functional/Insights/TelemetryTest',
            'Functional/Insights/UsageSummaryTest',
            'Integration/Insights/DailyVisitorsTest',
            'Integration/Insights/StoredPersonPathsTest',
        ],
        'contact and mail' => [
            'Functional/Contact/ContactAttachmentTest',
            'Functional/Contact/ContactFormAdapterTest',
            'Functional/Contact/ContactInboxTest',
            'Functional/Contact/ContactMailsTest',
            'Functional/Contact/ContactRepliesTest',
            'Functional/Contact/ContactConversationTest',
            'Functional/Contact/ContactRequestProbeTest',
            'Functional/Contact/ContactRequestTest',
            'Integration/Contact/ContactImportMigrationTest',
            'Functional/Mail/MailAccountAdminTest',
            'Functional/Mail/MailOutboxProfileTest',
            'Functional/Mail/MailOutboxTest',
            'Functional/Mail/MailPreviewsTest',
            'Functional/Mail/MailRetentionTest',
            'Functional/Newsletter/NewsletterAdminTest',
            'Functional/Newsletter/NewsletterBulkListsTest',
            'Functional/Newsletter/NewsletterCampaignTest',
            'Functional/Newsletter/NewsletterHardeningTest',
            'Functional/Newsletter/NewsletterRecoveryTest',
            'Functional/Newsletter/NewsletterListsTest',
            'Functional/Newsletter/NewsletterResubscribeTest',
            'Functional/Newsletter/NewsletterSignupProtectionTest',
            'Functional/Newsletter/NewsletterSignupTest',
            'Functional/Newsletter/NewsletterTrashTest',
            'Functional/Newsletter/NewsletterUnsubscribeTest',
            'Integration/Contact/ContactMailTemplatesTest',
            'Integration/Contact/ContactThreadMigrationTest',
            'Integration/Contact/TrashSpamContactRequestsTest',
            'Integration/Contact/ReceiveContactAttachmentTest',
            'Integration/Mail/BounceHandlingTest',
            'Integration/Mail/BounceRecognitionTest',
            'Integration/Mail/BlockedAddressNamesTest',
            'Functional/Mail/BlockNamesAfterADeletionTest',
            'Integration/Mail/MailLeftoversTest',
            'Integration/Mail/CrashWindowTest',
            'Integration/Mail/FailedMailRetryTest',
            'Integration/Mail/MailBudgetTest',
            'Integration/Mail/MailDispatcherTest',
            'Integration/Mail/MailDuringBackupTest',
            'Integration/Mail/MailErasureRaceTest',
            'Integration/Mail/MailMessageTest',
            'Integration/Mail/MailSmtpWireSnapshotTest',
            'Integration/Mail/MessageIdDeliveryTest',
            'Integration/Mail/RetainMailRecordsTest',
            'Integration/Mail/SentCopyFilingTest',
            'Integration/Mail/SmtpHandshakeVerifierTest',
            'Integration/Mail/SuppressionKeyLifetimeTest',
            'Integration/Mail/SuppressionRetentionTest',
            'Integration/Mail/TransactionCommitOwnershipTest',
            'Integration/Mail/TwoWorkersClaimOneIntentTest',
            'Integration/Newsletter/CampaignSendingTest',
            'Integration/Newsletter/MailAdmissionPassTest',
            'Integration/Newsletter/CampaignTargetFenceTest',
            'Integration/Newsletter/NewsletterErasureTest',
        ],
        'publication' => [
            'Integration/Comment/CommentFoundationTest',
            'Integration/Comment/CommentNameMigrationTest',
            'Integration/Comment/SpamRetentionTest',
            'Integration/Comment/SpamRetentionTransactionTest',
            'Functional/Comment/PublicCommentsTest',
            'Functional/Comment/AdminCommentsTest',
            'Functional/Comment/GuestCommentTest',
            'Functional/Comment/CommentOperationsTest',
            'Functional/Comment/CommentNotificationTest',
            'Functional/Comment/CommentDemoPrivacyTest',
            'Functional/Comment/CommentV3Test',
            'Functional/Content/EditorPageApiTest',
            'Functional/Content/PostListingApiTest',
            'Functional/Content/PageAdministrationApiTest',
            'Functional/Content/ContentAdministrationApiTest',
            'Functional/Content/PublicPageTest',
            'Functional/Content/PagePublicationApiTest',
            'Functional/Content/TrustedPageWriterTest',
            'Integration/Fixtures/V4PageSetTest',
            'Integration/Fixtures/V4ProjectSetTest',
            'Integration/Content/ContentMigrationTest',
            'Functional/Site/PageBlocksApiTest',
            'Functional/Site/ContentLanguageStatesApiTest',
            'Functional/Site/ContentUpgradeWindowApiTest',
            'Functional/Site/PostLanguageStatesApiTest',
            'Functional/Blog/PublicationReadinessApiTest',
            'Functional/Blog/PublishWithReferencesTest',
            'Functional/Site/OperatorReleaseTest',
            'Integration/Blog/BlogBodyTest',
            'Integration/Blog/BlogMappingTest',
            'Integration/Blog/PublicationMediaReadinessTest',
            'Integration/Blog/TaxonomyLifecycleTest',
            'Integration/Media/MediaPublicationTest',
        ],
        'data loss' => [
            'Integration/Fixtures/SetOperatorExamplesTest',
            'Integration/Fixtures/SetOperatorTest',
            'Integration/Fixtures/V4SetOperatorTest',
            'Integration/Media/MediaLockStorageTest',
            'Integration/Fixtures/SetSettingsTest',
            'Integration/Fixtures/V4SetSettingsTest',
            'Integration/Blog/ContentUpgradeTest',
            'Functional/Blog/DemoBackupExposureTest',
            'Functional/Site/FormattingReferenceCleanupTest',
            'Integration/Blog/BlogDisplaySearchMigrationTest',
            'Integration/Fixtures/FixturesCommandTest',
            'Integration/Media/MediaFolderTransactionsTest',
            'Integration/Media/MediaMigrationTest',
            'Integration/Media/MediaRecordsTest',
            'Integration/Newsletter/SubscriberNameMigrationTest',
            'Functional/Shared/FinishRestoreTest',
            'Functional/Shared/RecordsCarryOverColumnsTest',
            'Functional/Shared/RecordsCarryOverEdgesTest',
            'Functional/Shared/RecordsCarryOverErasureTest',
            'Functional/Shared/RecordsCarryOverFailuresTest',
            'Functional/Shared/RecordsCarryOverFormatTest',
            'Functional/Shared/RecordsCarryOverGuardsTest',
            'Functional/Shared/RecordsCarryOverLossTest',
            'Functional/Shared/RecordsCarryOverStorageTest',
            'Functional/Shared/RecordsCarryOverTargetTest',
            'Functional/Shared/RecordsCarryOverTest',
            'Integration/Shared/DatabaseCredentialsTest',
            'Integration/Shared/MariaDbCollationTest',
            'Integration/Shared/ModuleMigrationTest',
            'Integration/Shared/BackupSchemaTest',
            'Integration/Shared/MigrationMemoryTest',
            'Integration/Shared/SchemaDriftCheckTest',
            'Integration/Site/ConcurrentSettingsSaveTest',
            'Integration/Site/OperatorDemoSeedTest',
            'Integration/Site/OperatorDeveloperMigrationTest',
            'Integration/Site/SeedLogCanaryTest',
            'Integration/Site/SeedTest',
            'Integration/Site/SettingsMigrationTest',
        ],
        'media security' => [
            'Functional/Media/MediaByKeyTest',
            'Functional/Media/MediaDocumentTest',
            'Functional/Media/MediaReleaseDeliveryTest',
            'Functional/Media/MediaUploadTest',
            'Functional/Media/SummaryAuthorizationTest',
            'Integration/Media/MediaPublicRoutesTest',
        ],
        'guards' => [
            'Architecture/CoreIndependenceTest',
            'Architecture/CriticalGroupTest',
        ],
    ];

    public function testEveryRiskAreaListsAtLeastOneClass(): void
    {
        foreach (self::CRITICAL as $area => $classes) {
            self::assertNotSame([], $classes, \sprintf('The risk area "%s" lists no critical class.', $area));
        }
    }

    public function testEveryUnitTestClassIsCritical(): void
    {
        $missing = [];
        $scanned = 0;

        foreach ($this->testFiles('Unit') as $file) {
            ++$scanned;

            if (!$this->isCritical($file)) {
                $missing[] = $this->relative($file);
            }
        }

        self::assertGreaterThan(0, $scanned, 'The scan must find the unit tests, otherwise this guard checks nothing.');
        self::assertSame([], $missing, 'Unit test classes without #[Group(\'critical\')]: ' . implode(', ', $missing));
    }

    public function testTheCriticalListMatchesTheGroupExactly(): void
    {
        $listed = array_merge(...array_values(self::CRITICAL));
        $found = [];

        foreach (['Functional', 'Integration', 'Architecture'] as $suite) {
            foreach ($this->testFiles($suite) as $file) {
                if ($this->isCritical($file)) {
                    $found[] = substr($this->relative($file), \strlen('tests/'), -\strlen('.php'));
                }
            }
        }

        sort($listed);
        sort($found);

        self::assertSame($listed, array_values(array_unique($listed)), 'A class is listed twice in CRITICAL.');
        self::assertSame(
            [],
            array_values(array_diff($found, $listed)),
            'Classes with #[Group(\'critical\')] that CRITICAL does not list (add a line, or remove the attribute): ' . implode(', ', array_diff($found, $listed)),
        );
        self::assertSame(
            [],
            array_values(array_diff($listed, $found)),
            'Classes listed in CRITICAL that lack #[Group(\'critical\')] (add the attribute, or remove the line): ' . implode(', ', array_diff($listed, $found)),
        );
    }

    /** @return list<string> */
    private function testFiles(string $suite): array
    {
        $files = [];

        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($this->testsDirectory() . '/' . $suite, \FilesystemIterator::SKIP_DOTS)) as $file) {
            \assert($file instanceof \SplFileInfo);

            if (str_ends_with($file->getFilename(), 'Test.php')) {
                $files[] = $file->getPathname();
            }
        }

        sort($files);

        return $files;
    }

    private function isCritical(string $file): bool
    {
        $source = file_get_contents($file);

        return false !== $source && 1 === preg_match('/^#\[Group\(\'critical\'\)\]\R(?:#\[.*\]\R)*(?:final |abstract |readonly )*class /m', $source);
    }

    private function testsDirectory(): string
    {
        return \dirname(__FILE__, 2);
    }

    private function relative(string $file): string
    {
        return 'tests/' . substr($file, \strlen($this->testsDirectory()) + 1);
    }
}
