<?php

declare(strict_types=1);

namespace App\Core\Comment\Infrastructure\Persistence;

use App\Core\Comment\Application\CommentAdministration;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;

final readonly class DbalCommentAdministration implements CommentAdministration
{
    public function __construct(
        private AdminCommentRead $read,
        private AdminCommentActions $actions,
        private AuthorizationCheckerInterface $authorization,
    ) {
    }

    public function listing(array $query): array
    {
        $this->permit();

        return $this->read->listing($query);
    }

    public function detail(string $id): array
    {
        $this->permit();

        return $this->read->detail($id);
    }

    public function bulk(array $body): array
    {
        $this->permit();

        return $this->actions->bulk($body);
    }

    public function reply(string $id, array $body): string
    {
        $this->permit();

        return $this->actions->reply($id, $body);
    }

    private function permit(): void
    {
        if (!$this->authorization->isGranted('comments.read')) {
            throw new AccessDeniedException();
        }
    }
}
