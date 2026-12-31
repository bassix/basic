<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure;

use App\Core\Comment\Application\CommentNotification;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\NotificationCapacity;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\OperatorDelivery;
use App\Core\Site\Application\CommentRulesReader;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\OperatorMailRouting;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;

/**
 * Optional mail with no guest address, account identifier or state-changing link.
 * The caller owns MailAdmission through commit; capacity checks here never acquire a second fence.
 */
final readonly class PlanCommentNotification implements CommentNotification
{
    public const string OCCASION = 'comment-notification';
    private const int EXCERPT_LENGTH = 500;

    public function __construct(
        private CommentRulesReader $rules,
        private MailRoutingReader $routing,
        private SiteBrandReader $brand,
        private OperatorMailFooter $footer,
        private NotificationCapacity $capacity,
        private MailDispatcher $mails,
        private LoggerInterface $logger,
        private OperatorDelivery $delivery = new OperatorDelivery(),
    ) {
    }

    public function plan(Comment $comment): void
    {
        if (CommentStatus::Pending !== $comment->status() || true !== ($this->rules)()?->notifyOperator) {
            return;
        }
        $routing = ($this->routing)();
        $brand = ($this->brand)();

        if (!$routing instanceof OperatorMailRouting || !$brand instanceof SiteBrand) {
            $this->skipped($comment, 'configuration');

            return;
        }
        $recipients = [] !== $routing->moderationRecipients ? $routing->moderationRecipients : $routing->contactRecipients;
        $recipients = array_values(array_unique(array_filter($recipients, MailConfiguration::isAddress(...))));

        $deliverable = array_filter($recipients, fn (string $address): bool => null === $this->delivery->failure('operator', $address));

        if ([] !== $deliverable && !$this->capacity->allows(\count($deliverable))) {
            $this->skipped($comment, 'capacity_or_recipients');

            return;
        }
        $branding = new BrandingSnapshot(
            $brand->siteName,
            $brand->defaultLocale,
            $brand->locales,
            $brand->themePrimary,
            $brand->themeSecondary,
            $brand->themeTertiary,
            operatorFooter: ($this->footer)($brand->locales),
        );

        if ([] === $recipients) {
            $this->skipped($comment, 'capacity_or_recipients');

            foreach ($this->delivery->missing(self::OCCASION, $comment->id, 'operator', $branding) as $failure) {
                $this->mails->dispatch($failure);
            }

            return;
        }

        foreach ($recipients as $address) {
            $this->mails->dispatch(new NotificationRequest(
                self::OCCASION,
                $comment->id,
                'operator',
                $address,
                $brand->defaultLocale,
                $branding,
                [
                    'post'    => $comment->postTitle,
                    'name'    => $comment->authorName,
                    'message' => mb_substr($comment->message, 0, self::EXCERPT_LENGTH),
                    'path'    => '/admin/comments/' . $comment->id,
                ],
            ));
        }
    }

    private function skipped(Comment $comment, string $reason): void
    {
        $this->logger->notice('Comment stored without notification.', [
            'event'   => 'comment_notification_skipped',
            'comment' => $comment->id,
            'reason'  => $reason,
        ]);
    }
}
