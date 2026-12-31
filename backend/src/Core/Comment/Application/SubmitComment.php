<?php

declare(strict_types=1);

namespace App\Core\Comment\Application;

use App\Core\Comment\Domain\AuthorKind;
use App\Core\Comment\Domain\Comment;
use App\Core\Comment\Domain\CommentStatus;
use App\Core\Content\Application\CommentPost;
use App\Core\Content\Application\CommentPosts;
use App\Core\Mail\Application\MailAdmission;
use App\Core\Shared\Application\AntiSpam\ChallengeCheck;
use App\Core\Shared\Application\AntiSpam\HeuristicCheck;
use App\Core\Shared\Application\AntiSpam\HoneypotCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\TokenCheck;
use App\Core\Shared\Application\AntiSpam\Verdict;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Module\ModuleRegistry;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpKernel\Exception\AccessDeniedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/** Shared visitor admission; a customer identity comes only from Identity's locked live-account check. */
final readonly class SubmitComment
{
    public const string LOCK = 'comment_admission';
    public const int LOCK_TTL = 300;
    private const int DUPLICATE_SECONDS = 60;
    private const int POST_TITLE_MAX = 200;

    public function __construct(
        private CommentPosts $posts,
        private Comments $comments,
        private CommentPolicy $policy,
        private ModuleGate $modules,
        private HoneypotCheck $honeypot,
        private TokenCheck $token,
        private CommentBudgets $budgets,
        private HeuristicCheck $heuristic,
        private ChallengeCheck $challenge,
        private Clock $clock,
        private MailAdmission $admission,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private CommentAudit $audit,
        private LoggerInterface $abuseLogger,
        private CommentNotification $notification,
    ) {
    }

    public function __invoke(Submission $submission, ?string $accountId = null, ?string $accountName = null): void
    {
        if (!$this->modules->isActive(ModuleRegistry::COMMENTS)) {
            throw new NotFoundHttpException();
        }
        $post = $this->posts->find($submission->fields['post'] ?? '', $submission->locale);

        if (!$post instanceof CommentPost) {
            throw new NotFoundHttpException();
        }

        if (!$post->open || (null === $accountId && $this->policy->customersOnly())) {
            throw new AccessDeniedHttpException();
        }
        $early = $this->honeypot->check($submission) ?? $this->token->check($submission);

        if ($early instanceof Verdict) {
            $this->finish($early);

            return;
        }
        $lock = $this->locks->createLock(self::LOCK, self::LOCK_TTL);

        if (!$lock->acquire(true)) {
            throw new Rejected(Rejection::StoreUnavailable);
        }

        try {
            $this->admit($submission, $post, $accountId, $accountName);
        } finally {
            $lock->release();
        }
    }

    private function admit(Submission $submission, CommentPost $post, ?string $accountId, ?string $accountName): void
    {
        $input = new CommentInput($submission, $accountName);
        $this->budgets->admit($submission->client, $input->email, $accountId);
        $since = $this->clock->now()->modify('-' . self::DUPLICATE_SECONDS . ' seconds');

        if ($this->comments->duplicate($post->id, $input->hash, $since)) {
            $this->finish(Verdict::dropped('duplicate'));

            return;
        }
        $parent = $submission->fields['parent'] ?? null;
        $this->validate($input, $parent, $post, null === $accountId);
        $normalized = new Submission(
            $submission->form,
            $submission->client,
            $input->email,
            '',
            $submission->token,
            ['name' => $input->name, 'message' => $input->message],
            locale: $submission->locale,
            challenge: $submission->challenge,
        );
        $nameLinks = 1 === preg_match('~(?:https?://|www\.)\S~i', $input->name);
        $verdict = $nameLinks ? Verdict::spam('name_link') : ($this->heuristic->check($normalized) ?? Verdict::ok());

        if (Result::Spam !== $verdict->result) {
            $verdict = $this->challenge->check($normalized) ?? $verdict;
        }
        $this->finish($verdict);
        $status = Result::Spam === $verdict->result ? CommentStatus::Spam : CommentStatus::Pending;
        $comment = new Comment(
            Uuid::v7()->toRfc4122(),
            $post->id,
            mb_substr($post->title, 0, self::POST_TITLE_MAX),
            $post->locale,
            $parent,
            null === $accountId ? AuthorKind::Guest : AuthorKind::Customer,
            $accountId,
            $input->name,
            null === $accountId ? $input->email : null,
            $input->message,
            $input->hash,
            $status,
            $this->clock->now(),
        );
        // Source admission precedes mail admission; the shared fence covers both the capacity check and commit.
        $this->admission->within(function () use ($comment): void {
            $this->comments->add($comment);
            $this->audit->record($comment, null);
            $this->notification->plan($comment);
        });
    }

    private function finish(Verdict $verdict): void
    {
        $this->abuseLogger->info('Comment admission decided.', [
            'event'  => 'comment_submission',
            'result' => $verdict->result->value,
            'reason' => $verdict->reason,
        ]);

        match ($verdict->result) {
            Result::Expired => throw new Rejected(Rejection::TokenExpired),
            Result::Invalid => throw new Rejected(Rejection::tryFrom($verdict->reason) ?? Rejection::InvalidRequest, violations: $verdict->violations),
            default         => null,
        };
    }

    private function validate(CommentInput $input, ?string $parent, CommentPost $post, bool $guest): void
    {
        try {
            $input->validate($guest);

            if (null !== $parent && !$this->comments->acceptsParent($parent, $post->id, $post->locale)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'parent', 'code' => 'invalid']]);
            }
        } catch (Rejected $refused) {
            $this->finish(Verdict::invalid($refused->reason->value, $refused->violations));
        }
    }
}
