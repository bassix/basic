<?php

declare(strict_types=1);

namespace App\Core\Comment\Module;

use App\Core\Comment\Application\SettingsSchema;
use App\Core\Comment\Infrastructure\CommentNotices;
use App\Core\Comment\Infrastructure\ContentSet\CommentSection;
use App\Core\Comment\Infrastructure\Persistence\EraseCommentData;
use App\Core\Comment\Infrastructure\Persistence\RetainedCommentData;
use App\Core\Comment\Infrastructure\Scheduler\TrashSpamComments;
use App\Core\Identity\Domain\Profile;
use App\Core\Shared\Module\Disclosure;
use App\Core\Shared\Module\ModuleProvider;
use App\Core\Shared\Module\ModuleRegistry;
use App\Core\Shared\Module\PrivacySection;
use App\Core\Shared\Module\StarterModule;

final class ModuleDefinition implements ModuleProvider
{
    private const array COMMENTS = ['comments.read', 'comments.moderate', 'comments.delete'];

    public static function comments(): StarterModule
    {
        return new StarterModule(
            context: 'Comment',
            kind: 'optional',
            actions: [self::COMMENTS],
            grants: [
                Profile::Admin->value     => self::COMMENTS,
                Profile::Editorial->value => self::COMMENTS,
            ],
            routes: ['/api/comments', '/api/account/comments', '/api/admin/comments'],
            requires: [ModuleRegistry::BLOG],
            exempt: [
                ['pattern' => '~^/api/admin/comments$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/comments/[0-9a-fA-F-]{36}$~D', 'methods' => ['GET']],
                ['pattern' => '~^/api/admin/comments/bulk$~D', 'methods' => ['POST']],
            ],
            alwaysActions: ['comments.read', 'comments.delete'],
            mailKinds: [
                4 => 'comment-notification',
            ],
            retainedMail: ['comment-notification'],
            settings: SettingsSchema::FIELDS,
            privacy: Disclosure::Section,
            probes: [RetainedCommentData::class],
            erasers: [EraseCommentData::class],
            deletionLabels: ['Comments', 'Kommentare', 'Commentaires', 'Comentarios', 'Commenti', 'Reacties', 'Komentarze'],
            settingsRead: 'settings.content.read',
            settingsWrite: 'settings.content.write',
            settingsPosition: 2,
            id: ModuleRegistry::COMMENTS,
            position: 7,
            privacySection: new PrivacySection(ModuleRegistry::COMMENTS),
            actionPrefixes: ['comments.'],
            public: 6,
            requiresPrivacyConfirmation: true,
            contentModels: ['v4'],
            contentSetSection: CommentSection::class,
            retentionTasks: [TrashSpamComments::class, CommentNotices::class],
            statusMail: ['mail.status.read.editorial' => ['comment-notification']],
        );
    }

    public function module(): StarterModule
    {
        return self::comments();
    }
}
